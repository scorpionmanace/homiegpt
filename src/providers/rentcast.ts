import type { Feature, Home, ListingType } from '../core/types.js';
import { UserFacingError, type Area, type AreaListings, type ListingProvider } from './listings.js';
import { HOUR, type FileStore } from './store.js';

const BASE = 'https://api.rentcast.io/v1';
const PAGE = 500;
const SOURCE = 'RentCast listings';

/** The fields we read, as documented at developers.rentcast.io. */
export interface RentCastRecord {
  id: string;
  formattedAddress: string;
  city: string;
  state: string;
  zipCode: string;
  latitude: number;
  longitude: number;
  propertyType?: string;
  bedrooms?: number;
  bathrooms?: number;
  squareFootage?: number;
  lotSize?: number;
  yearBuilt?: number;
  hoa?: { fee?: number };
  price?: number;
  daysOnMarket?: number;
  lastSeenDate?: string;
  listingAgent?: { name?: string; phone?: string };
  listingOffice?: { name?: string; phone?: string };
  features?: Partial<Record<Feature, boolean>>;
}

export function toHome(r: RentCastRecord, type: ListingType | null): Home {
  const f = r.features ?? {};
  const features: Home['features'] = {};
  for (const key of ['garage', 'pool', 'fireplace', 'cooling'] as const) {
    if (typeof f[key] === 'boolean') features[key] = f[key];
  }
  return {
    id: r.id,
    address: r.formattedAddress,
    city: r.city,
    state: r.state,
    zip: r.zipCode,
    lat: r.latitude,
    lng: r.longitude,
    listing_type: type,
    price: r.price ?? null,
    property_type: r.propertyType ?? null,
    bedrooms: r.bedrooms ?? null,
    bathrooms: r.bathrooms ?? null,
    square_feet: r.squareFootage ?? null,
    lot_square_feet: r.lotSize ?? null,
    year_built: r.yearBuilt ?? null,
    hoa_fee: r.hoa?.fee ?? null,
    days_on_market: r.daysOnMarket ?? null,
    features,
    agent:
      r.listingAgent || r.listingOffice
        ? {
            name: r.listingAgent?.name ?? null,
            office: r.listingOffice?.name ?? null,
            phone: r.listingAgent?.phone ?? r.listingOffice?.phone ?? null,
          }
        : null,
    last_seen: r.lastSeenDate ?? null,
    url: null,
    source: type ? SOURCE : 'RentCast property records',
  };
}

/** RentCast matches city names case-sensitively. Leave mixed case, such as McKinney, alone. */
export function cityName(city: string): string {
  const name = city.trim();
  if (name !== name.toLowerCase() && name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase());
}

const hasLocation = (r: RentCastRecord) => Number.isFinite(r.latitude) && Number.isFinite(r.longitude);

export interface RentCastOptions {
  apiKey: string;
  store: FileStore;
  monthlyLimit: number;
  fetch?: typeof fetch;
  now?: () => Date;
}

export class RentCastProvider implements ListingProvider {
  private readonly fetch: typeof fetch;
  private readonly now: () => Date;
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private budgetLock: Promise<void> = Promise.resolve();

  constructor(private readonly options: RentCastOptions) {
    this.fetch = options.fetch ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  load(area: Area, type: ListingType): Promise<AreaListings> {
    const city = cityName(area.city ?? '');
    const state = area.state?.trim().toUpperCase() ?? '';
    const key = `area:${type}:${area.zip ?? `${city}|${state}`}`;
    return this.once(key, 24 * HOUR, async () => {
      const params = new URLSearchParams({ status: 'Active', limit: String(PAGE), includeTotalCount: 'true' });
      if (area.zip) params.set('zipCode', area.zip);
      else {
        params.set('city', city);
        params.set('state', state);
      }
      const path = type === 'sale' ? '/listings/sale' : '/listings/rental/long-term';
      const response = await this.request(`${path}?${params}`);
      const records = response.status === 404 ? [] : ((await response.json()) as RentCastRecord[]);
      const homes = records.filter((r) => hasLocation(r) && r.propertyType !== 'Land').map((r) => toHome(r, type));
      // Below a full page we have everything, whatever we filtered out.
      const total = records.length < PAGE ? homes.length : Number(response.headers.get('x-total-count') ?? 0);
      return {
        homes,
        total_available: Math.max(total, homes.length),
        fetched_at: this.now().toISOString(),
        sample: false,
        source: SOURCE,
      };
    });
  }

  async record(address: string): Promise<Home | null> {
    const found = await this.once(`record:${address.toLowerCase()}`, 30 * 24 * HOUR, async () => {
      const response = await this.request(
        `/properties?${new URLSearchParams({ address, limit: '1' })}`,
        // Single addresses may use a third of the budget, so they can't starve searches.
        Math.floor(this.options.monthlyLimit / 3),
      );
      const records = response.status === 404 ? [] : ((await response.json()) as RentCastRecord[]);
      const first = records.find(hasLocation);
      return { home: first ? toHome(first, null) : null };
    });
    return found.home;
  }

  /** Serves from cache, and shares one request between simultaneous callers. */
  private once<T>(key: string, maxAge: number, work: () => Promise<T>): Promise<T> {
    const running = this.inFlight.get(key) as Promise<T> | undefined;
    if (running) return running;
    const job = (async () => {
      const cached = await this.options.store.get<T>(key, maxAge);
      if (cached) return cached;
      const value = await work();
      await this.options.store.set(key, value);
      return value;
    })().finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, job);
    return job;
  }

  private async request(path: string, limit = this.options.monthlyLimit): Promise<Response> {
    await this.spend(limit);
    const response = await this.fetch(BASE + path, {
      headers: { 'X-Api-Key': this.options.apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new UserFacingError("The listing service didn't respond. Try again in a minute.");
    });
    if (response.ok || response.status === 404) return response;
    if (response.status === 401 || response.status === 403) throw new UserFacingError('The listing service rejected this server\'s API key.');
    if (response.status === 429) throw new UserFacingError('The listing service is rate limiting this server. Try again in a minute.');
    throw new UserFacingError(`The listing service returned an error (${response.status}). Try again later.`);
  }

  /** Counts the request before sending it, one caller at a time, so the limit can't be overrun. */
  private spend(limit: number): Promise<void> {
    const next = this.budgetLock.then(async () => {
      const key = `budget:${this.now().toISOString().slice(0, 7)}`;
      const used = (await this.options.store.get<number>(key)) ?? 0;
      if (used >= limit) {
        throw new UserFacingError(
          "This server has used its listing requests for the month, so it can't load a new area. Areas loaded in the last 24 hours still work.",
        );
      }
      await this.options.store.set(key, used + 1);
    });
    this.budgetLock = next.catch(() => undefined);
    return next;
  }
}

