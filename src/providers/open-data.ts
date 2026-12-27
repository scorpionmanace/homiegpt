import type { BoundingBox, FireService, FireZone, FloodService, FloodZone, Geocoder, Located, Place, PlaceCategory, PlacesService, Point, RoutingService } from '../core/types.js';
import { getJson, Pace, ServerPool, type Fetch, type Server } from './net.js';
import { HOUR, type FileStore } from './store.js';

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
  readonly source = 'US Census Bureau and OpenStreetMap address lookup';
  /** OpenStreetMap's rule for its address search: one request a second, counting all our users together. */
  private readonly nominatimPace: Pace;
  constructor(
    private readonly store: FileStore,
    private readonly doFetch: Fetch = fetch,
    gapMs = 1_000,
  ) {
    this.nominatimPace = new Pace(1, gapMs);
  }

  async locate(address: string): Promise<Located | null> {
    return this.store.remember(`geocode:v3:${address.trim().toLowerCase()}`, 90 * 24 * HOUR, async () => {
      let censusDown = false;
      const census = await this.census(address).catch(() => {
        censusDown = true;
        return null;
      });
      const hit = census ?? (await this.nominatimPace.run(() => this.nominatim(address)));
      // During an outage "not found" means nothing, so don't say it and don't remember it.
      if (!hit && censusDown) throw new Error('The Census geocoder is unavailable');
      return hit;
    });
  }

  private async census(address: string): Promise<Located | null> {
    if (!/\d/.test(address)) return null;
    const query = new URLSearchParams({ address, benchmark: 'Public_AR_Current', format: 'json' });
    const data = await getJson<CensusResponse>(this.doFetch, `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${query}`, { retry: true });
    const m = data.result.addressMatches[0];
    if (!m) return null;
    const { city, state, zip } = m.addressComponents;
    return { lat: m.coordinates.y, lng: m.coordinates.x, matched: m.matchedAddress, city, state, zip, precision: 'address' };
  }

  private async nominatim(address: string): Promise<Located | null> {
    const query = new URLSearchParams({ q: address, format: 'jsonv2', countrycodes: 'us', limit: '1', addressdetails: '1' });
    const [r] = await getJson<NominatimResult[]>(this.doFetch, `https://nominatim.openstreetmap.org/search?${query}`, { retry: true });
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
const overpassServers = (): (Server & { covers: (box: BoundingBox) => boolean })[] => [
  // North America only. It would answer "nothing there" for Hawaii and Puerto Rico, which lie south of 24 degrees.
  // Its limit is four queries at once.
  { url: 'https://ovp.dresel.systems/api-na/interpreter', pace: new Pace(4), covers: (box) => box.south > 24 },
  { url: 'https://overpass.private.coffee/api/interpreter', pace: new Pace(4), covers: () => true },
];

export class OverpassPlaces implements PlacesService {
  readonly source = 'OpenStreetMap';
  private readonly pool: ServerPool<ReturnType<typeof overpassServers>[number]>;
  constructor(
    private readonly store: FileStore,
    private readonly doFetch: Fetch = fetch,
    patienceMs?: number,
  ) {
    this.pool = new ServerPool(overpassServers(), patienceMs);
  }

  async find(category: PlaceCategory, box: BoundingBox): Promise<Place[]> {
    // Snap outward to a 0.05 degree grid so similar searches share one cached answer.
    const down = (n: number) => Math.floor(n * 20) / 20;
    const up = (n: number) => Math.ceil(n * 20) / 20;
    const area = [down(box.south), down(box.west), up(box.north), up(box.east)].map((n) => n.toFixed(2)).join(',');
    return this.store.remember(`places:v2:${category}:${area}`, 30 * 24 * HOUR, async () => {
      const query = new URLSearchParams({ data: `[out:json][timeout:10];nwr${OSM_FILTERS[category]}(${area});out center;` });
      const elements = await this.pool.ask(
        async ({ url }, signal) => {
          const data = await getJson<OverpassResponse>(this.doFetch, url, { init: { method: 'POST', body: query }, timeoutMs: 12_000, signal });
          // Overpass reports a timeout with status 200, an empty list and a remark.
          if (data.remark) throw new Error(data.remark);
          if (!Array.isArray(data.elements)) throw new Error('answered without a list');
          return data.elements;
        },
        (server) => server.covers(box),
      );
      return elements.flatMap((e): Place[] => {
        const lat = e.lat ?? e.center?.lat;
        const lng = e.lon ?? e.center?.lon;
        return lat === undefined || lng === undefined ? [] : [{ lat, lng, name: e.tags?.name ?? `an unnamed ${category.replace('_', ' ')}` }];
      });
    });
  }
}

/** The public OSRM servers accept at most 100 points a request, including the destination. */
const OSRM_BATCH = 90;

export class OsrmRouting implements RoutingService {
  readonly source = 'OSRM routing on OpenStreetMap';
  private readonly pool: ServerPool<Server>;
  constructor(
    private readonly store: FileStore,
    private readonly doFetch: Fetch = fetch,
    gapMs = 1_000,
  ) {
    // Same map, same software, same answers. Both ask for at most one request a second.
    this.pool = new ServerPool([
      { url: 'https://router.project-osrm.org', pace: new Pace(4, gapMs) },
      { url: 'https://routing.openstreetmap.de/routed-car', pace: new Pace(4, gapMs) },
    ]);
  }

  async driveMinutes(origins: Point[], destination: Point): Promise<(number | null)[]> {
    const at = (p: Point) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`;
    const key = `routes:${at(destination)}`;
    // Refining a search asks for the same homes again, so remember each one.
    const known = (await this.store.get<Record<string, number | null>>(key, 30 * 24 * HOUR)) ?? {};
    const missing = [...new Set(origins.map(at))].filter((o) => !(o in known));
    for (let i = 0; i < missing.length; i += OSRM_BATCH) {
      const batch = missing.slice(i, i + OSRM_BATCH);
      const sources = batch.map((_, n) => n).join(';');
      const path = `/table/v1/driving/${[...batch, at(destination)].join(';')}?sources=${sources}&destinations=${batch.length}&annotations=duration`;
      const durations = await this.pool.ask(async ({ url }, signal) => {
        const data = await getJson<{ durations?: (number | null)[][] }>(this.doFetch, `${url}${path}`, { signal });
        if (!Array.isArray(data.durations)) throw new Error('answered without drive times');
        return data.durations;
      });
      batch.forEach((o, n) => {
        const seconds = durations[n]?.[0];
        known[o] = seconds == null ? null : seconds / 60;
      });
    }
    // Losing the cache only costs a repeat lookup.
    if (missing.length > 0) await this.store.set(key, known).catch(() => undefined);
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
  const data = await getJson<{ features?: { attributes: T }[] }>(doFetch, `${layer}/query?${query}`, { retry: true, timeoutMs: 10_000 });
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
    return this.store.remember(`flood:v3:${at}`, 90 * 24 * HOUR, async () => {
      const [hit] = await zonesAt<{ FLD_ZONE: string; SFHA_TF: string }>(
        this.doFetch, 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28', at, 'FLD_ZONE,SFHA_TF',
      );
      return hit ? { zone: hit.FLD_ZONE, risk: floodRisk(hit.FLD_ZONE, hit.SFHA_TF) } : null;
    });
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
    return this.store.remember(`fire:v2:${at}`, 90 * 24 * HOUR, async () => {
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
      return zone;
    });
  }
}
