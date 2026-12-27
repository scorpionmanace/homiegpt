import type { BoundingBox, FireService, FireZone, FloodService, FloodZone, Geocoder, Located, Place, PlaceCategory, PlacesService, Point, RoutingService } from '../core/types.js';
import { HOUR, type FileStore } from './store.js';

type Fetch = typeof fetch;
const USER_AGENT = 'homiegpt (https://github.com/scorpionmanace/homiegpt)';

async function getJson<T>(doFetch: Fetch, url: string, init: RequestInit = {}, timeout = 15_000): Promise<T> {
  const response = await doFetch(url, {
    ...init,
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...init.headers },
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error(`${new URL(url).host} returned ${response.status}`);
  return (await response.json()) as T;
}

interface CensusResponse {
  result: {
    addressMatches: {
      matchedAddress: string;
      coordinates: { x: number; y: number };
      addressComponents: { city: string; state: string; zip: string };
    }[];
  };
}
interface NominatimResult {
  lat: string;
  lon: string;
  display_name: string;
  address?: { house_number?: string; city?: string; town?: string; village?: string; 'ISO3166-2-lvl4'?: string; postcode?: string };
}

/** Street addresses come from the US Census Bureau. Cities and landmarks fall back to OpenStreetMap. */
export class OpenGeocoder implements Geocoder {
  constructor(
    private readonly store: FileStore,
    private readonly doFetch: Fetch = fetch,
  ) {}

  async locate(address: string): Promise<Located | null> {
    const key = `geocode:v2:${address.trim().toLowerCase()}`;
    const cached = await this.store.get<{ hit: Located | null }>(key, 90 * 24 * HOUR);
    if (cached) return cached.hit;
    let censusDown = false;
    const census = await this.census(address).catch(() => {
      censusDown = true;
      return null;
    });
    const hit = census ?? (await this.nominatim(address));
    // During an outage "not found" means nothing, so don't say it and don't remember it.
    if (!hit && censusDown) throw new Error('The Census geocoder is unavailable');
    await this.store.set(key, { hit });
    return hit;
  }

  private async census(address: string): Promise<Located | null> {
    if (!/\d/.test(address)) return null;
    const query = new URLSearchParams({ address, benchmark: 'Public_AR_Current', format: 'json' });
    const data = await getJson<CensusResponse>(this.doFetch, `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${query}`);
    const m = data.result.addressMatches[0];
    if (!m) return null;
    const { city, state, zip } = m.addressComponents;
    return { lat: m.coordinates.y, lng: m.coordinates.x, matched: m.matchedAddress, city, state, zip, precision: 'address' };
  }

  private async nominatim(address: string): Promise<Located | null> {
    const query = new URLSearchParams({ q: address, format: 'jsonv2', countrycodes: 'us', limit: '1', addressdetails: '1' });
    const [r] = await getJson<NominatimResult[]>(this.doFetch, `https://nominatim.openstreetmap.org/search?${query}`);
    if (!r) return null;
    const a = r.address ?? {};
    return {
      lat: Number(r.lat),
      lng: Number(r.lon),
      matched: r.display_name.split(',').slice(0, 2).join(','),
      city: a.city ?? a.town ?? a.village ?? '',
      state: a['ISO3166-2-lvl4']?.replace('US-', '') ?? '',
      zip: a.postcode ?? '',
      precision: a.house_number ? 'address' : 'area',
    };
  }
}

const OSM_FILTERS: Record<PlaceCategory, string> = {
  supermarket: '["shop"="supermarket"]',
  park: '["leisure"="park"]',
  school: '["amenity"="school"]',
  transit_stop: '["public_transport"="platform"]',
  cafe: '["amenity"="cafe"]',
  gym: '["leisure"="fitness_centre"]',
  pharmacy: '["amenity"="pharmacy"]',
  hospital: '["amenity"="hospital"]',
};

interface OverpassResponse {
  elements: { lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: { name?: string } }[];
  remark?: string;
}

/**
 * Public Overpass servers whose published policy allows apps, in the order we try them. The best-known one,
 * overpass-api.de, is left out: it is meant for the OpenStreetMap community, and it refuses some hosts.
 */
const OVERPASS_SERVERS: { url: string; covers: (box: BoundingBox) => boolean }[] = [
  // North America only. It would answer "nothing there" for Hawaii and Puerto Rico, which lie south of 24 degrees.
  { url: 'https://ovp.dresel.systems/api-na/interpreter', covers: (box) => box.south > 24 },
  { url: 'https://overpass.private.coffee/api/interpreter', covers: () => true },
];
/** A server that failed goes to the back of the line for this long, so a hanging one isn't waited for every time. */
const OVERPASS_REST_MS = 5 * 60_000;
/** The strictest of the servers allows four queries at once. */
const OVERPASS_LANES = 4;

export class OverpassPlaces implements PlacesService {
  readonly source = 'OpenStreetMap';
  private readonly lanes: Promise<unknown>[] = Array.from({ length: OVERPASS_LANES }, () => Promise.resolve());
  private next = 0;
  private readonly restingUntil = new Map<string, number>();
  constructor(
    private readonly store: FileStore,
    private readonly doFetch: Fetch = fetch,
  ) {}

  /** Tries each server in turn. Fails only when all of them do, and says what each one answered. */
  private async query(query: string, box: BoundingBox): Promise<OverpassResponse> {
    const problems: string[] = [];
    const resting = ({ url }: { url: string }) => Number((this.restingUntil.get(url) ?? 0) > Date.now());
    const servers = OVERPASS_SERVERS.filter((s) => s.covers(box)).sort((a, b) => resting(a) - resting(b));
    for (const { url } of servers) {
      try {
        const data = await getJson<OverpassResponse>(this.doFetch, url, { method: 'POST', body: new URLSearchParams({ data: query }) }, 12_000);
        // Overpass reports a timeout with status 200, an empty list and a remark.
        if (data.remark) throw new Error(data.remark);
        if (!Array.isArray(data.elements)) throw new Error('answered without a list');
        return data;
      } catch (error) {
        this.restingUntil.set(url, Date.now() + OVERPASS_REST_MS);
        const { message, cause } = error as Error & { cause?: { code?: string } };
        problems.push(`${new URL(url).host}: ${message}${cause?.code ? ` (${cause.code})` : ''}`);
      }
    }
    throw new Error(problems.join('; '));
  }

  private inLane<T>(work: () => Promise<T>): Promise<T> {
    const lane = this.next++ % OVERPASS_LANES;
    const result = this.lanes[lane]!.then(work);
    this.lanes[lane] = result.catch(() => undefined);
    return result;
  }

  async find(category: PlaceCategory, box: BoundingBox): Promise<Place[]> {
    // Snap outward to a 0.05 degree grid so similar searches share one cached answer.
    const down = (n: number) => Math.floor(n * 20) / 20;
    const up = (n: number) => Math.ceil(n * 20) / 20;
    const area = [down(box.south), down(box.west), up(box.north), up(box.east)].map((n) => n.toFixed(2)).join(',');
    const key = `places:${category}:${area}`;
    const cached = await this.store.get<Place[]>(key, 30 * 24 * HOUR);
    if (cached) return cached;
    const data = await this.inLane(() => this.query(`[out:json][timeout:10];nwr${OSM_FILTERS[category]}(${area});out center;`, box));
    const places = data.elements.flatMap((e): Place[] => {
      const lat = e.lat ?? e.center?.lat;
      const lng = e.lon ?? e.center?.lon;
      return lat === undefined || lng === undefined ? [] : [{ lat, lng, name: e.tags?.name ?? `an unnamed ${category.replace('_', ' ')}` }];
    });
    await this.store.set(key, places);
    return places;
  }
}

/** The public OSRM server accepts at most 100 points a request, including the destination. */
const OSRM_BATCH = 90;

export class OsrmRouting implements RoutingService {
  readonly source = 'OSRM routing on OpenStreetMap';
  constructor(
    private readonly store: FileStore,
    private readonly doFetch: Fetch = fetch,
    private readonly url = 'https://router.project-osrm.org',
  ) {}

  async driveMinutes(origins: Point[], destination: Point): Promise<(number | null)[]> {
    const at = (p: Point) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`;
    const key = `routes:${at(destination)}`;
    // Refining a search asks for the same homes again, so remember each one.
    const known = (await this.store.get<Record<string, number | null>>(key, 30 * 24 * HOUR)) ?? {};
    const missing = [...new Set(origins.map(at))].filter((o) => !(o in known));
    for (let i = 0; i < missing.length; i += OSRM_BATCH) {
      const batch = missing.slice(i, i + OSRM_BATCH);
      const sources = batch.map((_, n) => n).join(';');
      const data = await getJson<{ durations: (number | null)[][] }>(
        this.doFetch,
        `${this.url}/table/v1/driving/${[...batch, at(destination)].join(';')}?sources=${sources}&destinations=${batch.length}&annotations=duration`,
      );
      batch.forEach((o, n) => {
        const seconds = data.durations[n]?.[0];
        known[o] = seconds == null ? null : seconds / 60;
      });
    }
    if (missing.length > 0) await this.store.set(key, known);
    return origins.map((o) => known[at(o)]!);
  }
}

/** Only X, B and C are studied and outside the high-risk area. D and anything unfamiliar is undetermined. */
export function floodRisk(zone: string, highRiskArea: string): FloodZone['risk'] {
  if (highRiskArea === 'T') return 'high';
  return ['X', 'B', 'C'].includes(zone) ? 'not_high' : 'undetermined';
}

/** The map zones that contain a point, from an ArcGIS layer. */
async function zonesAt<T>(doFetch: Fetch, layer: string, lngLat: string, fields: string): Promise<T[]> {
  const query = new URLSearchParams({
    geometry: lngLat,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: fields,
    returnGeometry: 'false',
    f: 'json',
  });
  const data = await getJson<{ features?: { attributes: T }[] }>(doFetch, `${layer}/query?${query}`);
  // ArcGIS reports failures with status 200, so a missing list is an error, not "unmapped".
  if (!data.features) throw new Error(`${new URL(layer).host} returned an error`);
  return data.features.map((f) => f.attributes);
}

/** FEMA's National Flood Hazard Layer. Layer 28 holds the flood hazard zones. */
export class FemaFlood implements FloodService {
  readonly source = 'FEMA National Flood Hazard Layer';
  constructor(
    private readonly store: FileStore,
    private readonly doFetch: Fetch = fetch,
  ) {}

  async zone(point: Point): ReturnType<FloodService['zone']> {
    const at = `${point.lng.toFixed(5)},${point.lat.toFixed(5)}`;
    const key = `flood:v2:${at}`;
    type Zone = Awaited<ReturnType<FloodService['zone']>>;
    const cached = await this.store.get<{ zone: Zone }>(key, 90 * 24 * HOUR);
    if (cached) return cached.zone;
    const [hit] = await zonesAt<{ FLD_ZONE: string; SFHA_TF: string }>(
      this.doFetch, 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28', at, 'FLD_ZONE,SFHA_TF',
    );
    const zone = hit ? { zone: hit.FLD_ZONE, risk: floodRisk(hit.FLD_ZONE, hit.SFHA_TF) } : null;
    await this.store.set(key, { zone });
    return zone;
  }
}

const FIRE_LAYERS = 'https://services1.arcgis.com/jUJYIo9tSA7EHvfZ/arcgis/rest/services';
/** The map's names, worst first. City maps also mark the areas they looked at and found outside every zone. */
const FIRE_CLASSES: [string, FireZone][] = [['Very High', 'Very High'], ['High', 'High'], ['Moderate', 'Moderate'], ['NonWildland', 'none']];

/**
 * CAL FIRE's Fire Hazard Severity Zones. Cities and state land are separate maps, and a home is on one of them:
 * local areas as recommended in 2025, and state areas in force since April 2024.
 */
export class CalFireZones implements FireService {
  readonly source = 'CAL FIRE Fire Hazard Severity Zones (state 2024, local 2025)';
  constructor(
    private readonly store: FileStore,
    private readonly doFetch: Fetch = fetch,
  ) {}

  async zone(home: Point & { state: string }): ReturnType<FireService['zone']> {
    if (home.state !== 'CA') return null;
    const at = `${home.lng.toFixed(5)},${home.lat.toFixed(5)}`;
    const key = `fire:v1:${at}`;
    const cached = await this.store.get<{ zone: FireZone }>(key, 90 * 24 * HOUR);
    if (cached) return cached.zone;
    // Both must answer: a missing map must never hide a worse zone.
    const maps = await Promise.all(
      ['FHSALRA25_v1_All', 'FHSZSRA_23_3'].map((map) =>
        zonesAt<{ FHSZ_Description: string }>(this.doFetch, `${FIRE_LAYERS}/${map}/FeatureServer/0`, at, 'FHSZ_Description'),
      ),
    );
    const found = maps.flat().map((z) => z.FHSZ_Description);
    // On neither map means nobody rated it, not that it's safe.
    const zone = found.length === 0 ? 'unmapped' : FIRE_CLASSES.find(([name]) => found.includes(name))?.[1];
    if (!zone) throw new Error(`Unfamiliar fire zone: ${found.join(', ')}`);
    await this.store.set(key, { zone });
    return zone;
  }
}
