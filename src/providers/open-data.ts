import type { BoundingBox, FloodService, Geocoder, Place, PlaceCategory, PlacesService, Point, RoutingService } from '../core/types.js';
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
  address?: { city?: string; town?: string; village?: string; 'ISO3166-2-lvl4'?: string; postcode?: string };
}

/** Street addresses come from the US Census Bureau. Cities and landmarks fall back to OpenStreetMap. */
export class OpenGeocoder implements Geocoder {
  constructor(
    private readonly store: FileStore,
    private readonly doFetch: Fetch = fetch,
  ) {}

  async locate(address: string): ReturnType<Geocoder['locate']> {
    const key = `geocode:${address.trim().toLowerCase()}`;
    const cached = await this.store.get<{ hit: Awaited<ReturnType<Geocoder['locate']>> }>(key, 90 * 24 * HOUR);
    if (cached) return cached.hit;
    const hit = (await this.census(address).catch(() => null)) ?? (await this.nominatim(address));
    await this.store.set(key, { hit });
    return hit;
  }

  private async census(address: string) {
    if (!/\d/.test(address)) return null;
    const query = new URLSearchParams({ address, benchmark: 'Public_AR_Current', format: 'json' });
    const data = await getJson<CensusResponse>(this.doFetch, `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${query}`);
    const m = data.result.addressMatches[0];
    return m ? { lat: m.coordinates.y, lng: m.coordinates.x, matched: m.matchedAddress, ...m.addressComponents } : null;
  }

  private async nominatim(address: string) {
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
}

export class OverpassPlaces implements PlacesService {
  readonly source = 'OpenStreetMap';
  constructor(
    private readonly store: FileStore,
    private readonly doFetch: Fetch = fetch,
    private readonly url = 'https://overpass-api.de/api/interpreter',
  ) {}

  async find(category: PlaceCategory, box: BoundingBox): Promise<Place[]> {
    // Snap outward to a 0.05 degree grid so similar searches share one cached answer.
    const down = (n: number) => Math.floor(n * 20) / 20;
    const up = (n: number) => Math.ceil(n * 20) / 20;
    const area = [down(box.south), down(box.west), up(box.north), up(box.east)].map((n) => n.toFixed(2)).join(',');
    const key = `places:${category}:${area}`;
    const cached = await this.store.get<Place[]>(key, 30 * 24 * HOUR);
    if (cached) return cached;
    const query = `[out:json][timeout:20];nwr${OSM_FILTERS[category]}(${area});out center;`;
    const data = await getJson<OverpassResponse>(
      this.doFetch,
      this.url,
      { method: 'POST', body: new URLSearchParams({ data: query }) },
      25_000,
    );
    const places = data.elements.flatMap((e): Place[] => {
      const lat = e.lat ?? e.center?.lat;
      const lng = e.lon ?? e.center?.lon;
      return lat === undefined || lng === undefined ? [] : [{ lat, lng, name: e.tags?.name ?? `an unnamed ${category.replace('_', ' ')}` }];
    });
    await this.store.set(key, places);
    return places;
  }
}

export class OsrmRouting implements RoutingService {
  readonly source = 'OSRM routing on OpenStreetMap';
  constructor(
    private readonly doFetch: Fetch = fetch,
    private readonly url = 'https://router.project-osrm.org',
  ) {}

  async driveMinutes(origins: Point[], destination: Point): Promise<(number | null)[]> {
    const coordinates = [...origins, destination].map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
    const sources = origins.map((_, i) => i).join(';');
    const data = await getJson<{ durations: (number | null)[][] }>(
      this.doFetch,
      `${this.url}/table/v1/driving/${coordinates}?sources=${sources}&destinations=${origins.length}&annotations=duration`,
    );
    return data.durations.map(([seconds]) => (seconds == null ? null : seconds / 60));
  }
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
    const key = `flood:${at}`;
    type Zone = Awaited<ReturnType<FloodService['zone']>>;
    const cached = await this.store.get<{ zone: Zone }>(key, 90 * 24 * HOUR);
    if (cached) return cached.zone;
    const query = new URLSearchParams({
      geometry: at,
      geometryType: 'esriGeometryPoint',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      outFields: 'FLD_ZONE,SFHA_TF',
      returnGeometry: 'false',
      f: 'json',
    });
    const data = await getJson<{ features?: { attributes: { FLD_ZONE: string; SFHA_TF: string } }[]; error?: unknown }>(
      this.doFetch,
      `https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query?${query}`,
    );
    // ArcGIS reports failures with status 200, so a missing list is an error, not "unmapped".
    if (!data.features) throw new Error('FEMA returned an error');
    const hit = data.features[0]?.attributes;
    const zone = hit ? { zone: hit.FLD_ZONE, high_risk: hit.SFHA_TF === 'T' } : null;
    await this.store.set(key, { zone });
    return zone;
  }
}
