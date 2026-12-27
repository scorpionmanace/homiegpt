import { z } from 'zod';

export const LISTING_FIELDS = [
  'price',
  'bedrooms',
  'bathrooms',
  'square_feet',
  'lot_square_feet',
  'year_built',
  'hoa_fee',
  'days_on_market',
  'property_type',
] as const;
export type ListingField = (typeof LISTING_FIELDS)[number];
export type NumericField = Exclude<ListingField, 'property_type'>;

export const PROPERTY_TYPES = [
  'Single Family',
  'Condo',
  'Townhouse',
  'Manufactured',
  'Multi-Family',
  'Apartment',
] as const;

export const FEATURES = ['garage', 'pool', 'fireplace', 'cooling'] as const;
export type Feature = (typeof FEATURES)[number];

export const PLACE_CATEGORIES = [
  'supermarket',
  'park',
  'school',
  'transit_stop',
  'cafe',
  'gym',
  'pharmacy',
  'hospital',
] as const;
export type PlaceCategory = (typeof PLACE_CATEGORIES)[number];

export const LISTING_TYPES = ['sale', 'rent'] as const;
export type ListingType = (typeof LISTING_TYPES)[number];

/**
 * One flat shape for every kind of criterion. Assistants differ in how well they
 * handle nested unions in tool schemas, so the per-kind rules live in superRefine.
 */
export const criterionSchema = z
  .object({
    label: z.string().min(1).max(120).describe("The need in the user's own words, kept short, for example 'Walk to groceries' or '1.5 miles from work'"),
    kind: z
      .enum(['listing_field', 'feature', 'near_place', 'distance', 'commute', 'flood_zone', 'fire_zone', 'unverifiable'])
      .describe(
        "How to check it. near_place: miles to the nearest place of one type, such as a supermarket. distance: miles to one particular address or landmark, such as an office. commute: minutes' drive to one. Never turn miles into minutes, or minutes into miles. These three mean 'within': for 'at least 5 miles from', use unverifiable. fire_zone covers California only. Use 'unverifiable' for anything the other kinds can't check, such as natural light or noise. Never drop a need.",
      ),
    importance: z.enum(['must', 'nice']).describe("'must' only for a firm limit the user stated, such as a budget or number of bedrooms. 'nice' for softer words: near, close to, lots of, ideally"),
    field: z.enum(LISTING_FIELDS).optional().describe('For listing_field'),
    min: z.number().optional().describe('For listing_field: lowest acceptable value, inclusive'),
    max: z.number().optional().describe('For listing_field: highest acceptable value, inclusive'),
    one_of: z.array(z.enum(PROPERTY_TYPES)).min(1).optional().describe('For listing_field with field property_type'),
    feature: z.enum(FEATURES).optional().describe('For feature'),
    category: z.enum(PLACE_CATEGORIES).optional().describe('For near_place'),
    max_miles: z.number().positive().max(100).optional().describe('For near_place (up to 25) and distance (up to 100): straight-line miles. A short walk is about 0.5'),
    to_address: z.string().min(3).max(200).optional().describe('For distance and commute: the destination. Give the full street address with city and state. If the user names a business or building, look its address up first'),
    max_minutes: z.number().positive().max(240).optional().describe('For commute: longest one-way drive'),
    question: z.string().max(300).optional().describe('For unverifiable: a question the user could ask the agent'),
  })
  .superRefine((c, ctx) => {
    const need = (ok: boolean, message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', message: `"${c.label}": ${message}` });
    };
    if (c.kind === 'listing_field') {
      need(c.field !== undefined, 'listing_field needs a field');
      if (c.field === 'property_type') need(c.one_of !== undefined, 'property_type needs one_of');
      else need(c.min !== undefined || c.max !== undefined, 'needs min or max');
      need(c.min === undefined || c.max === undefined || c.min <= c.max, 'min is greater than max');
    }
    if (c.kind === 'feature') need(c.feature !== undefined, 'feature needs a feature name');
    if (c.kind === 'near_place') need(!!c.category && c.max_miles !== undefined, 'near_place needs category and max_miles');
    if (c.kind === 'near_place') need((c.max_miles ?? 0) <= 25, 'near_place looks up to 25 miles around');
    if (c.kind === 'distance') need(!!c.to_address && c.max_miles !== undefined, 'distance needs to_address and max_miles');
    if (c.kind === 'commute') need(!!c.to_address && c.max_minutes !== undefined, 'commute needs to_address and max_minutes');
  });
export type Criterion = z.infer<typeof criterionSchema>;

export interface Point {
  lat: number;
  lng: number;
}

export interface Home extends Point {
  id: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  /** null when we only know the address, so availability is not confirmed. */
  listing_type: ListingType | null;
  price: number | null;
  property_type: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  square_feet: number | null;
  lot_square_feet: number | null;
  year_built: number | null;
  hoa_fee: number | null;
  days_on_market: number | null;
  /** A missing key means the source doesn't say. */
  features: Partial<Record<Feature, boolean>>;
  agent: { name: string | null; office: string | null; phone: string | null } | null;
  last_seen: string | null;
  /** The page this home was found on, when it came from outside our listings. */
  url: string | null;
  source: string;
}

/** 'claimed' means the listing says so and nothing has confirmed it. It never counts as met. */
export type CheckStatus = 'met' | 'missed' | 'claimed' | 'unknown';

export interface Check {
  label: string;
  importance: 'must' | 'nice';
  status: CheckStatus;
  evidence: string;
  source: string;
  /** What the need is about, such as 'commute' or 'supermarket'. Picks the icon. */
  topic?: string;
  /** The evidence in a word or two, such as '28 min'. */
  short?: string;
  /** Minutes, miles or dollars, where lower is better. Used to rank homes that both meet a need. */
  value?: number;
  /** What to ask the agent, for a need the data can't answer. */
  question?: string;
}

export interface Place extends Point {
  name: string;
}

export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface Located extends Point {
  matched: string;
  city: string;
  state: string;
  zip: string;
  /** 'area' is a city, ZIP or street: fine as a destination, but not a home. */
  precision: 'address' | 'area';
}

export interface Geocoder {
  readonly source: string;
  locate(address: string): Promise<Located | null>;
}
export interface PlacesService {
  readonly source: string;
  find(category: PlaceCategory, box: BoundingBox): Promise<Place[]>;
}
export interface RoutingService {
  readonly source: string;
  /** Minutes from each origin, in order. null when no route exists. */
  driveMinutes(origins: Point[], destination: Point): Promise<(number | null)[]>;
}
export interface FloodZone {
  zone: string;
  /** FEMA's zone D means the risk was never studied, which is not the same as low. */
  risk: 'high' | 'not_high' | 'undetermined';
}

export interface FloodService {
  readonly source: string;
  /** null when the area isn't mapped. */
  zone(point: Point): Promise<FloodZone | null>;
}

/** 'none' is mapped as outside every hazard zone. 'unmapped' is not on the state's maps, such as federal land. */
export type FireZone = 'Very High' | 'High' | 'Moderate' | 'none' | 'unmapped';

export interface FireService {
  readonly source: string;
  /** null outside California. */
  zone(home: Point & { state: string }): Promise<FireZone | null>;
}

export interface Services {
  geocoder: Geocoder;
  places: PlacesService;
  routing: RoutingService;
  flood: FloodService;
  fire: FireService;
}

export interface EvaluatedHome {
  home: Home;
  checks: Check[];
  /** Position among all the homes checked, starting at 1. */
  rank?: number;
  /** What put it above or below its neighbour. */
  why?: string;
}
