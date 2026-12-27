import { createHash } from 'node:crypto';
import { z } from 'zod';
import { evaluate, unavailable } from '../core/criteria.js';
import { asksAboutResidents, FAIR_HOUSING_MESSAGE } from '../core/fair-housing.js';
import { rank } from '../core/rank.js';
import { rankHomes, type RankedResult } from '../core/search.js';
import { asStated } from '../core/stated.js';
import { exclusionText, homeFacts, homeText, questionsFor, score } from '../core/text.js';
import { criterionSchema, LISTING_TYPES, PROPERTY_TYPES, type Check, type Criterion, type EvaluatedHome, type Home, type Services } from '../core/types.js';
import { describeArea, UserFacingError, type ListingProvider } from '../providers/listings.js';
import { withDeadline } from './deadline.js';
import { HOUR, type FileStore } from '../providers/store.js';

const criteria = z
  .array(criterionSchema)
  .max(12)
  .describe('Every need the user mentioned, one entry each. Include the ones that can\'t be checked, as unverifiable.');

export const searchInput = z.object({
  city: z.string().min(2).max(80).optional().describe('US city. Give city and state, or zip'),
  state: z.string().length(2).optional().describe('Two-letter state code, for example CA'),
  zip: z.string().regex(/^\d{5}$/).optional().describe('Five-digit ZIP code. More complete than a large city'),
  listing_type: z.enum(LISTING_TYPES).describe('sale or rent'),
  criteria,
  limit: z.number().int().min(1).max(10).default(5).describe('Homes to return'),
  offset: z.number().int().min(0).max(190).default(0).describe('Skip this many homes, to see more results'),
});
export const showInput = z.object({
  search_id: z.string().describe('From search_homes or check_homes'),
  home_ids: z.array(z.string()).min(1).max(10).optional().describe('Homes to show. Defaults to the best five'),
});
export const detailsInput = z.object({ search_id: z.string().describe('From search_homes or check_homes'), home_id: z.string() });
export const compareInput = z.object({
  search_id: z.string().describe('From search_homes or check_homes'),
  home_ids: z.array(z.string()).min(2).max(4).describe('Two to four homes from that search'),
});
const foundHome = z.object({
  address: z.string().min(5).max(200).describe('Full street address with city and state'),
  url: z.string().max(500).regex(/^https?:\/\//).optional().describe('The listing page it came from'),
  listing_type: z.enum(LISTING_TYPES).optional(),
  price: z.number().positive().optional().describe('Asking price, or monthly rent'),
  bedrooms: z.number().min(0).optional(),
  bathrooms: z.number().min(0).optional(),
  square_feet: z.number().positive().optional(),
  year_built: z.number().int().optional(),
  hoa_fee: z.number().min(0).optional().describe('Monthly'),
  property_type: z.enum(PROPERTY_TYPES).optional(),
  listing_quotes: z
    .array(
      z.object({
        label: z.string().max(120).describe('Label of the criterion it speaks to, exactly as given in criteria'),
        quote: z.string().min(3).max(160).describe('A short phrase copied word for word from the listing'),
      }),
    )
    .max(12)
    .optional()
    .describe("What the listing says about needs we can't check. Shown as the listing's claim, not as confirmed. Leave out when it says nothing"),
});
export const checkInput = z.object({
  homes: z.array(foundHome).min(1).max(6).describe('Real homes you found or the user gave you. Only include facts you saw; never guess'),
  criteria,
});

/** Enough for every page a search can return, without storing a whole city per search. */
const SAVED_HOMES = 200;
/** Assistants stop waiting for a tool sooner or later, so answer with what we have by then. */
const DEADLINE_MS = 20_000;
const SEARCH_LIFETIME = 7 * 24 * HOUR;

interface SavedSearch extends Pick<RankedResult, 'ranked' | 'notes'> {
  id: string;
  total_matches: number;
  title: string;
  sample: boolean;
}

export interface Reply {
  text: string;
  data: Record<string, unknown>;
  /** For the cards only. Assistants don't read it, so it costs them nothing. */
  meta?: Record<string, unknown>;
}

const onScreen = (reply: string) =>
  `If your app displays cards, the user can already see these homes with prices, evidence and links: don't list them again, draw a map or call another display tool. Reply in a few sentences: ${reply} If your app shows text only, include the homes and their links in your reply.`;

/** What the reply should say. It must never call a home the best fit when the cards say nothing is confirmed. */
function guidance(homes: EvaluatedHome[]): string {
  if (homes.every((e) => e.checks.length === 0)) {
    return onScreen('No needs were given, so nothing was compared. Say what stands out, then ask what matters most to them.');
  }
  const has = (status: Check['status']) => homes.some((e) => e.checks.some((c) => c.status === status));
  const allMissAMust = homes.every((e) => e.checks.some((c) => c.importance === 'must' && c.status === 'missed'));
  // Checked and failed is a different answer from couldn't check, so this comes first.
  if (allMissAMust || (has('missed') && !has('met'))) {
    return onScreen("none of these homes really fits, so say that first and don't call any of them the best fit. Name the closest one and what it misses, then offer to look for others or relax that need.");
  }
  if (!has('met')) {
    return onScreen("Nothing could be confirmed for these homes. Say so and don't name a best fit. Say what the listings claim, if anything, then ask for one need that can be checked: budget, bedrooms, commute, distance to an address, places nearby, flood or fire zones.");
  }
  return onScreen('the best fit and why, the main trade-off, and one question.');
}
const KEEP_ORDER =
  'The # numbers are the ranking the user sees. Keep this order and these numbers in your reply. If you would choose differently, recommend that home by its number and say why.';
const SAMPLE_WARNING = 'SAMPLE DATA: these homes are invented for demonstration and are not real listings. Tell the user this.';

export class HomeService {
  constructor(
    private readonly listings: ListingProvider,
    private readonly services: Services,
    /** Holds searches only: old entries are deleted. */
    private readonly searches: FileStore,
  ) {}

  private lastPrune = 0;

  async search(raw: z.input<typeof searchInput>): Promise<Reply> {
    const parsed = searchInput.parse(raw);
    const input = { ...parsed, criteria: parsed.criteria.map(asStated) };
    if (!input.zip && !(input.city && input.state)) {
      throw new UserFacingError('Give a city with its two-letter state, or a ZIP code. Ask the user where they want to live.');
    }
    this.guard(input.criteria);
    const area = await this.listings.load(input, input.listing_type);
    const result = await rankHomes(area.homes, input.criteria, withDeadline(this.services, DEADLINE_MS));
    if (area.homes.length === 0) {
      result.notes.push(`No listings came back for ${describeArea(input)}. Check the spelling, or try a ZIP code.`);
    }
    if (area.total_available > area.homes.length) {
      result.notes.push(`Searched ${area.homes.length} of ${area.total_available} homes in ${describeArea(input)}. A ZIP code search would be more complete.`);
    }
    const id = `s_${createHash('sha256')
      .update(JSON.stringify([describeArea(input).toLowerCase(), input.listing_type, input.criteria, area.fetched_at]))
      .digest('hex')
      .slice(0, 10)}`;
    const title = `Homes ${input.listing_type === 'sale' ? 'for sale' : 'to rent'} in ${describeArea(input)}`;
    const saved: SavedSearch = {
      id,
      title,
      sample: area.sample,
      total_matches: result.ranked.length,
      ranked: result.ranked.slice(0, SAVED_HOMES),
      notes: result.notes,
    };
    await this.save(saved);

    const page = result.ranked.slice(input.offset, input.offset + input.limit);
    const advice = result.ranked.length < 3 ? exclusionText(result.exclusions) : null;
    const range = page.length ? `, showing ${input.offset + 1} to ${input.offset + page.length}` : '';
    return {
      text: join(
        area.sample && SAMPLE_WARNING,
        `${title}: ${result.ranked.length} of ${result.considered} homes fit${range}. search_id: ${id}`,
        ...result.notes,
        advice,
        ...page.map(homeText),
        credit(page),
        page.length > 0 && 'Call show_homes with this search_id to display these homes.',
      ),
      data: {
        search_id: id,
        title,
        sample: area.sample,
        total_matches: result.ranked.length,
        considered: result.considered,
        homes: page,
        exclusions: result.exclusions,
        notes: result.notes,
      },
    };
  }

  async show(input: z.infer<typeof showInput>): Promise<Reply> {
    const saved = await this.saved(input.search_id);
    const homes = input.home_ids ? this.pick(saved, input.home_ids) : saved.ranked.slice(0, 5);
    return {
      text: join(
        saved.sample && SAMPLE_WARNING,
        `${saved.title}: ${homes.length} of ${saved.total_matches} matches.`,
        KEEP_ORDER,
        ...homes.map(homeText),
        credit(homes),
      ),
      data: { view: 'results', search_id: saved.id, title: saved.title, sample: saved.sample, total_matches: saved.total_matches, homes, notes: saved.notes },
    };
  }

  async compare(input: z.infer<typeof compareInput>): Promise<Reply> {
    const saved = await this.saved(input.search_id);
    const homes = this.pick(saved, input.home_ids);
    const labels = homes[0]!.checks.map((c) => c.label);
    return {
      text: join(
        saved.sample && SAMPLE_WARNING,
        `Comparing ${homes.length} homes`,
        guidance(homes),
        KEEP_ORDER,
        homes.map((e) => `#${e.rank} ${e.home.address}: ${homeFacts(e.home)}. ${score(e.checks)}`).join('\n'),
        labels
          .map((label, row) => [label, ...homes.map((e) => `- #${e.rank}: ${e.checks[row]!.status}, ${e.checks[row]!.evidence}`)].join('\n'))
          .join('\n'),
        credit(homes),
      ),
      data: { view: 'comparison', search_id: saved.id, title: saved.title, sample: saved.sample, total_matches: saved.total_matches, homes, notes: [] },
      // Lets the user go back to all the homes when the comparison is the first thing shown.
      meta: { all_homes: saved.ranked.length <= 10 ? saved.ranked : saved.ranked.filter((e, i) => i < 5 || homes.includes(e)) },
    };
  }

  async details(input: z.infer<typeof detailsInput>): Promise<Reply> {
    const saved = await this.saved(input.search_id);
    const [entry] = this.pick(saved, [input.home_id]);
    return {
      text: join(saved.sample && SAMPLE_WARNING, homeText(entry!), extraFacts(entry!.home), questionText(entry!), credit([entry!])),
      data: { ...entry!, sample: saved.sample, questions: questionsFor(entry!.checks) },
    };
  }

  async check(given: z.infer<typeof checkInput>): Promise<Reply> {
    const input = { ...given, criteria: given.criteria.map(asStated) };
    this.guard(input.criteria);
    const found = [...new Map(input.homes.map((h) => [homeId(h.address), h])).values()];
    const started = Date.now();
    const services = withDeadline(this.services, DEADLINE_MS);
    // Look up destinations meanwhile. The checks ask again and get the same answer without waiting.
    for (const c of input.criteria) if (c.to_address && (c.kind === 'commute' || c.kind === 'distance')) void services.geocoder.locate(c.to_address).catch(() => undefined);
    const located = await Promise.all(found.map((h) => this.locate(h, services)));
    const homes = located.flatMap((l) => ('home' in l ? [l.home] : []));
    const notes = located.flatMap((l) => ('problem' in l ? [l.problem] : []));
    if (homes.length === 0) throw new UserFacingError(notes.join(' '));

    const facts = new Map(found.map((h) => [homeId(h.address), h]));
    const quotes = new Map(found.map((h) => [homeId(h.address), h.listing_quotes ?? []]));
    const evaluated = await evaluate(homes, input.criteria, services);
    console.error(`Checked ${homes.length} homes against ${input.criteria.length} needs in ${Date.now() - started} ms`);
    const ranked = rank(
      evaluated.map(({ home, checks }) => ({
        home,
        checks: checks.map((c, i) => withClaim(withOrigin(c, input.criteria[i]!, facts.get(home.id)!), quotes.get(home.id)!)),
      })),
    );

    const labels = new Set(input.criteria.map((c) => normal(c.label)));
    const stray = found.flatMap((h) => h.listing_quotes ?? []).filter((q) => !labels.has(normal(q.label)));

    const sample = this.onSampleData;
    const id = `c_${createHash('sha256').update(JSON.stringify([input, ranked])).digest('hex').slice(0, 10)}`;
    const title = ranked.length === 1 ? 'Home checked against your needs' : 'Homes checked against your needs';
    notes.push('Availability is not confirmed. Check the listing before relying on it.');
    await this.save({ id, title, sample, total_matches: ranked.length, ranked, notes });
    return {
      text: join(sample && SAMPLE_WARNING, `${title}. search_id: ${id}`,
        guidance(ranked), KEEP_ORDER, ...notes, stray.length > 0 && `Not used, because no criterion has these labels: ${stray.map((q) => q.label).join(', ')}.`, ...ranked.map(homeText), credit(ranked)),
      data: { view: 'results', search_id: id, title, sample, total_matches: ranked.length, homes: ranked, notes, availability_confirmed: false },
    };
  }

  private async locate(found: FoundHome, services: Services): Promise<{ home: Home } | { problem: string }> {
    let spot;
    try {
      spot = await services.geocoder.locate(found.address);
    } catch (error) {
      unavailable('address lookup', error);
      return { problem: `Couldn't look up "${found.address}": the address service didn't respond. Try again in a minute.` };
    }
    // A city or street is not a home, so judging its centre would be made-up evidence.
    if (spot?.precision !== 'address') {
      return { problem: `Couldn't find "${found.address}". It needs a full street address with city and state.` };
    }
    const zip = /\b(\d{5})(?:-\d{4})?\s*$/.exec(found.address)?.[1];
    if (zip && spot.zip && zip !== spot.zip) {
      return { problem: `"${found.address}" matched a home in ZIP ${spot.zip} instead. Check the address.` };
    }
    const { address, listing_quotes: _, ...given } = found;
    // Records cost listing budget, so only look one up when the caller knew nothing about the home.
    const knowsNothing = given.price === undefined && given.bedrooms === undefined;
    const record = knowsNothing ? await this.listings.record(address).catch(() => null) : null;
    return {
      home: {
        ...(record ?? BLANK_HOME),
        ...given,
        id: homeId(address),
        address,
        city: spot.city,
        state: spot.state,
        zip: spot.zip,
        lat: spot.lat,
        lng: spot.lng,
        url: found.url ?? null,
        source: record?.source ?? 'Details from the listing or the user',
      },
    };
  }

  private get onSampleData() {
    return this.services.places.source.startsWith('Sample');
  }

  private async save(search: SavedSearch) {
    // The cards already hold the homes, so a full disk only costs follow-up questions.
    await this.searches.set(`search:v2:${search.id}`, search).catch((error: unknown) => console.error('Could not save the search:', error instanceof Error ? error.message : error));
    if (Date.now() - this.lastPrune > HOUR) {
      this.lastPrune = Date.now();
      void this.searches.prune(SEARCH_LIFETIME).catch(() => undefined);
    }
  }

  private guard(list: Criterion[]) {
    if (list.some((c) => asksAboutResidents(`${c.label} ${c.question ?? ''}`))) throw new UserFacingError(FAIR_HOUSING_MESSAGE);
  }

  private async saved(id: string): Promise<SavedSearch> {
    const saved = await this.searches.get<SavedSearch>(`search:v2:${id}`, SEARCH_LIFETIME);
    if (!saved) throw new UserFacingError('That search has expired or the search_id is wrong. Run the search or check again.');
    return saved;
  }

  private pick(saved: SavedSearch, ids: string[]): EvaluatedHome[] {
    const unique = [...new Set(ids)];
    const found = unique.map((id) => saved.ranked.find((e) => e.home.id === id));
    const missing = unique.filter((_, i) => !found[i]);
    if (missing.length) throw new UserFacingError(`These home ids aren't in that search: ${missing.join(', ')}. Use the ids it returned.`);
    // Always in rank order, whatever order the ids came in.
    return (found as EvaluatedHome[]).sort((a, b) => a.rank! - b.rank!);
  }
}

type FoundHome = z.infer<typeof foundHome>;

const normal = (text: string) => text.trim().toLowerCase();

const homeId = (address: string) => `h_${createHash('sha256').update(normal(address)).digest('hex').slice(0, 8)}`;

const BLANK_HOME: Omit<Home, 'id' | 'address' | 'city' | 'state' | 'zip' | 'lat' | 'lng' | 'url' | 'source'> = {
  listing_type: null,
  price: null,
  property_type: null,
  bedrooms: null,
  bathrooms: null,
  square_feet: null,
  lot_square_feet: null,
  year_built: null,
  hoa_fee: null,
  days_on_market: null,
  features: {},
  agent: null,
  last_seen: null,
};

/** Prices and sizes passed to us were read from a page we haven't seen, so say so beside the value. */
function withOrigin(check: Check, criterion: Criterion, found: FoundHome): Check {
  const { field } = criterion;
  if (criterion.kind !== 'listing_field' || check.status === 'unknown' || !field) return check;
  if (found[field as keyof FoundHome] === undefined) return check;
  return { ...check, evidence: `${check.evidence}, ${found.url ? 'from the listing' : 'as given'}` };
}

/** A claim can fill a gap, but never overrides something we checked. */
function withClaim(check: Check, quotes: { label: string; quote: string }[]): Check {
  if (check.status !== 'unknown') return check;
  const quote = quotes.find((q) => normal(q.label) === normal(check.label))?.quote;
  return quote ? { ...check, status: 'claimed', short: 'Listing says', evidence: `The listing says: “${quote.trim()}”`, source: 'Listing text' } : check;
}

/** For assistants that can't show the cards, which carry the same credit. */
const credit = (homes: EvaluatedHome[]) =>
  homes.some((e) => e.checks.some((c) => c.source.includes('OpenStreetMap'))) && 'Map data © OpenStreetMap contributors (openstreetmap.org/copyright). Credit them if you present this without the cards.';

const join = (...parts: (string | null | false)[]) => parts.filter(Boolean).join('\n\n');

function extraFacts(home: Home): string {
  const lines = [
    home.year_built !== null && `Built in ${home.year_built}`,
    home.lot_square_feet !== null && `Lot: ${home.lot_square_feet.toLocaleString('en-US')} sq ft`,
    home.hoa_fee !== null && `HOA fee: $${home.hoa_fee} a month`,
    home.days_on_market !== null && `${home.days_on_market} days on market`,
    home.last_seen && `Last seen on the market: ${home.last_seen.slice(0, 10)}`,
    home.agent && `Listed by ${[home.agent.name, home.agent.office, home.agent.phone].filter(Boolean).join(', ')}`,
    home.url && `Listing: ${home.url}`,
    `Source: ${home.source}`,
  ];
  return lines.filter(Boolean).join('\n');
}

function questionText(entry: EvaluatedHome): string | null {
  const questions = questionsFor(entry.checks);
  return questions.length ? `Questions to ask:\n${questions.map((q) => `- ${q}`).join('\n')}` : null;
}
