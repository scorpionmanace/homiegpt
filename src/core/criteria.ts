import { boxAround, groupNearby, milesBetween, nearest } from './geo.js';
import type { Check, Criterion, EvaluatedHome, FireZone, FloodZone, Home, ListingField, NumericField, Place, Services } from './types.js';

type Verdict = Pick<Check, 'status' | 'evidence' | 'source' | 'question' | 'value' | 'short'>;

const FIELD_NAMES: Record<ListingField, string> = {
  price: 'price',
  bedrooms: 'bedrooms',
  bathrooms: 'bathrooms',
  square_feet: 'living area',
  lot_square_feet: 'lot size',
  year_built: 'year built',
  hoa_fee: 'HOA fee',
  days_on_market: 'days on market',
  property_type: 'property type',
};

const CATEGORY_NAMES = {
  supermarket: 'supermarket',
  park: 'park',
  school: 'school',
  transit_stop: 'transit stop',
  cafe: 'cafe',
  gym: 'gym',
  pharmacy: 'pharmacy',
  hospital: 'hospital',
} as const;

const number = new Intl.NumberFormat('en-US');

export function formatField(field: NumericField, value: number): string {
  switch (field) {
    case 'price':
      return `$${number.format(value)}`;
    case 'hoa_fee':
      return `$${number.format(value)} a month HOA fee`;
    case 'square_feet':
      return `${number.format(value)} sq ft`;
    case 'lot_square_feet':
      return `${number.format(value)} sq ft lot`;
    case 'year_built':
      return `Built in ${value}`;
    case 'days_on_market':
      return `${number.format(value)} days on market`;
    case 'bedrooms':
      return value === 0 ? 'Studio' : `${value} bedroom${value === 1 ? '' : 's'}`;
    case 'bathrooms':
      return `${value} bathroom${value === 1 ? '' : 's'}`;
  }
}

/** The same value, short enough to scan. */
export function shortField(field: NumericField, value: number): string {
  switch (field) {
    case 'bedrooms':
      return value === 0 ? 'Studio' : `${value} bd`;
    case 'bathrooms':
      return `${value} ba`;
    case 'hoa_fee':
      return `$${number.format(value)}/mo`;
    case 'year_built':
      return String(value);
    case 'days_on_market':
      return `${value} day${value === 1 ? '' : 's'}`;
    case 'lot_square_feet':
      return `${number.format(value)} sq ft`;
    case 'price':
    case 'square_feet':
      return formatField(field, value);
  }
}

const LOWER_IS_BETTER: ListingField[] = ['price', 'hoa_fee'];

function checkListingField(home: Home, c: Criterion): Verdict {
  const field = c.field!;
  const value = home[field];
  const source = home.source;
  if (value === null) return { status: 'unknown', evidence: `No ${FIELD_NAMES[field]} given`, source };
  if (field === 'property_type') {
    const met = (c.one_of as string[]).includes(value as string);
    return { status: met ? 'met' : 'missed', evidence: value as string, short: value as string, source };
  }
  const n = value as number;
  const met = (c.min === undefined || n >= c.min) && (c.max === undefined || n <= c.max);
  return { status: met ? 'met' : 'missed', evidence: formatField(field, n), short: shortField(field, n), source, ...(LOWER_IS_BETTER.includes(field) && { value: n }) };
}

function checkFeature(home: Home, c: Criterion): Verdict {
  const has = home.features[c.feature!];
  if (has === undefined) return { status: 'unknown', evidence: `No record of a ${c.feature}, either way`, source: home.source };
  return { status: has ? 'met' : 'missed', evidence: has ? `Has ${c.feature}` : `No ${c.feature}`, short: has ? 'Yes' : 'No', source: home.source };
}

const all = (homes: Home[], verdict: Verdict): Verdict[] => homes.map(() => verdict);

/** Judged as shown, to a tenth of a mile, so a card never says "1.5 mi" and misses a limit of 1.5. */
function judgeMiles(miles: number, to: string, limit: number): Unsourced {
  const shown = miles.toFixed(1);
  return {
    status: Number(shown) <= limit || miles <= limit ? 'met' : 'missed',
    evidence: `${shown} miles to ${to}, in a straight line (limit: ${limit})`,
    short: `${shown} mi`,
    value: miles,
  };
}

async function checkNearPlace(homes: Home[], c: Criterion, services: Services): Promise<Verdict[]> {
  const { source } = services.places;
  const name = CATEGORY_NAMES[c.category!];
  // One failed area must not blank out the others.
  const around = new Map<Home, Place[] | Unsourced>();
  await Promise.all(
    groupNearby(homes).map(async (group) => {
      const found = await services.places.find(c.category!, boxAround(group, c.max_miles!)).catch((error: unknown) => unavailable(source, error));
      for (const home of group) around.set(home, found);
    }),
  );
  return homes.map((home) => {
    const places = around.get(home)!;
    if (!Array.isArray(places)) return { ...places, source };
    const hit = nearest(home, places);
    if (!hit) return { status: 'missed', evidence: `No ${name} mapped within ${c.max_miles} miles`, short: 'None near', source };
    return { ...judgeMiles(hit.miles, hit.place.name, c.max_miles!), source };
  });
}

async function checkDistance(homes: Home[], c: Criterion, { geocoder }: Services): Promise<Verdict[]> {
  const { source } = geocoder;
  const to = await geocoder.locate(c.to_address!);
  if (!to) return all(homes, { status: 'unknown', evidence: `Couldn't find "${c.to_address}"`, source });
  // A street can run for miles, so its center is no stand-in for a house number we couldn't find.
  if (to.precision === 'area' && /^\s*\d+\s/.test(c.to_address!)) {
    return all(homes, { status: 'unknown', evidence: `Found ${to.matched}, but not that exact address`, source });
  }
  const name = to.precision === 'area' ? `the center of ${to.matched}` : to.matched;
  return homes.map((home) => ({ ...judgeMiles(milesBetween(home, to), name, c.max_miles!), source }));
}

async function checkCommute(homes: Home[], c: Criterion, services: Services): Promise<Verdict[]> {
  const { source } = services.routing;
  const destination = await services.geocoder.locate(c.to_address!);
  if (!destination) return all(homes, { status: 'unknown', evidence: `Couldn't find "${c.to_address}"`, source });
  const minutes = await services.routing.driveMinutes(homes, destination);
  return minutes.map((m) =>
    m === null
      ? { status: 'unknown', evidence: 'No driving route found', source }
      : {
          status: m <= c.max_minutes! ? 'met' : 'missed',
          evidence: `About ${Math.round(m)} minutes' drive to ${destination.matched}, without traffic`,
          source,
          short: `${Math.round(m)} min`,
          value: m,
        },
  );
}

const FLOOD_VERDICTS: Record<FloodZone['risk'], (zone: string) => Omit<Verdict, 'source'>> = {
  high: (zone) => ({ status: 'missed', evidence: `Flood zone ${zone}: high risk`, short: 'High risk' }),
  not_high: (zone) => ({ status: 'met', evidence: `Flood zone ${zone}: not high risk`, short: 'Not high' }),
  undetermined: (zone) => ({ status: 'unknown', evidence: `Flood zone ${zone}: FEMA hasn't determined the risk`, short: 'Not studied' }),
};

type Unsourced = Omit<Verdict, 'source'>;

const floodVerdict = (z: FloodZone | null): Unsourced =>
  z ? FLOOD_VERDICTS[z.risk](z.zone) : { status: 'unknown', evidence: 'Not covered by a flood map' };

/** The state rates how hazardous an area is. It isn't a forecast for one home, so the wording stays with the zone. */
function fireVerdict(zone: FireZone | null): Unsourced {
  if (zone === null) return { status: 'unknown', evidence: 'Fire zones are only checked in California' };
  if (zone === 'unmapped') return { status: 'unknown', evidence: "Not covered by the state's fire maps, which leave out federal land" };
  if (zone === 'none') return { status: 'met', evidence: "Outside California's fire hazard zones", short: 'No zone' };
  return { status: zone === 'Moderate' ? 'met' : 'missed', evidence: `${zone} fire hazard zone`, short: zone };
}

/** Hazard maps take one request per home. Eight at a time covers a whole check in one go, without flooding the services. */
async function checkZones<T>(homes: Home[], service: { source: string; zone: (home: Home) => Promise<T> }, judge: (zone: T) => Unsourced): Promise<Verdict[]> {
  const verdicts: Verdict[] = [];
  const batch = 8;
  for (let i = 0; i < homes.length; i += batch) {
    const checks = homes.slice(i, i + batch).map((h) =>
      service.zone(h).then(judge, (error: unknown) => unavailable(service.source, error)),
    );
    verdicts.push(...(await Promise.all(checks)).map((v) => ({ ...v, source: service.source })));
  }
  return verdicts;
}

/** The user sees "couldn't be checked"; the log says which service failed and why. It never includes an address. */
export function unavailable(source: string, error: unknown): Unsourced {
  const { message, cause } = error instanceof Error ? error : { message: String(error), cause: undefined };
  const code = (cause as { code?: string } | undefined)?.code;
  console.error(`Data source failed: ${source}: ${message}${code ? ` (${code})` : ''}`);
  return { status: 'unknown', evidence: "Couldn't be checked just now" };
}

const MILES = /(\d+(?:\.\d+)?|\.\d+)\s*-?\s*(?:miles?|mi)\b/i;
const TIME = /\b(?:min(?:ute)?s?|hours?|hrs?)\b/i;

/**
 * Assistants sometimes turn "within 1.5 miles of work" into a drive time they made up, or say it can't be checked.
 * The label holds the user's own words, so when it asks for miles to an address, that is what gets checked.
 */
export function asStated(c: Criterion): Criterion {
  if ((c.kind !== 'commute' && c.kind !== 'unverifiable') || !c.to_address || TIME.test(c.label)) return c;
  const miles = Number(MILES.exec(c.label)?.[1]);
  return miles > 0 && miles <= 100 ? { label: c.label, importance: c.importance, kind: 'distance', to_address: c.to_address, max_miles: miles } : c;
}

async function verdictsFor(homes: Home[], c: Criterion, services: Services): Promise<Verdict[]> {
  switch (c.kind) {
    case 'listing_field':
      return homes.map((h) => checkListingField(h, c));
    case 'feature':
      return homes.map((h) => checkFeature(h, c));
    case 'unverifiable': {
      const question = c.question ?? `Can you tell me about this: ${c.label}?`;
      return all(homes, { status: 'unknown', evidence: `Not in the data. Ask: ${question}`, short: "Can't check", source: 'none', question });
    }
    case 'near_place':
      return checkNearPlace(homes, c, services);
    case 'distance':
      return checkDistance(homes, c, services).catch((error: unknown) =>
        all(homes, { ...unavailable(services.geocoder.source, error), source: services.geocoder.source }),
      );
    case 'commute':
      return checkCommute(homes, c, services).catch((error: unknown) =>
        all(homes, { ...unavailable(services.routing.source, error), source: services.routing.source }),
      );
    case 'flood_zone':
      return checkZones(homes, services.flood, floodVerdict);
    case 'fire_zone':
      return checkZones(homes, services.fire, fireVerdict);
  }
}

function topicOf(c: Criterion): string {
  if (c.kind === 'listing_field') return c.field!;
  if (c.kind === 'feature') return c.feature!;
  if (c.kind === 'near_place') return c.category!;
  return c.kind;
}

/** Judges every criterion against every home. A failing service gives unknowns, never an error. */
export async function evaluate(homes: Home[], criteria: Criterion[], services: Services): Promise<EvaluatedHome[]> {
  if (homes.length === 0) return [];
  const columns = await Promise.all(criteria.map((c) => verdictsFor(homes, c, services)));
  return homes.map((home, row) => ({
    home,
    checks: criteria.map((c, col) => ({ label: c.label, importance: c.importance, topic: topicOf(c), ...columns[col]![row]! })),
  }));
}
