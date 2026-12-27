import { homedir } from 'node:os';
import { join } from 'node:path';
import { CalFireZones, FemaFlood, OpenGeocoder, OsrmRouting, OverpassPlaces } from '../providers/open-data.js';
import { NoListings } from '../providers/listings.js';
import { RentCastProvider } from '../providers/rentcast.js';
import { SampleListings, sampleServices } from '../providers/sample.js';
import { FileStore } from '../providers/store.js';
import { HomeService } from './service.js';

type Env = Record<string, string | undefined>;

export function readNumber(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, not "${raw}"`);
  return n;
}

export type Mode = 'sample' | 'check-only' | 'full';

/**
 * sample: invented homes and maps, offline, for demos and tests. Only when asked for.
 * check-only: no listing key, so the assistant finds homes and we check them on real maps.
 * full: our own listings as well.
 */
export function createService(env: Env): { service: HomeService; mode: Mode } {
  const dir = env.HOMIEGPT_DATA_DIR || join(homedir(), '.homiegpt');
  const searches = new FileStore(join(dir, 'searches'));
  if (env.HOMIEGPT_SAMPLE === '1') {
    return { service: new HomeService(new SampleListings(), sampleServices(), searches), mode: 'sample' };
  }
  const store = new FileStore(dir);
  const services = {
    geocoder: new OpenGeocoder(store),
    places: new OverpassPlaces(store),
    routing: new OsrmRouting(store),
    flood: new FemaFlood(store),
    fire: new CalFireZones(store),
  };
  const apiKey = env.RENTCAST_API_KEY;
  if (!apiKey) return { service: new HomeService(new NoListings(), services, searches), mode: 'check-only' };
  const listings = new RentCastProvider({ apiKey, store, monthlyLimit: readNumber(env, 'RENTCAST_MONTHLY_LIMIT', 45) });
  return { service: new HomeService(listings, services, searches), mode: 'full' };
}
