import { milesBetween } from '../core/geo.js';
import type { Home, ListingType, Place, PlaceCategory, Point, Services } from '../core/types.js';
import { PLACE_CATEGORIES } from '../core/types.js';
import { UserFacingError, type Area, type AreaListings, type ListingProvider } from './listings.js';

/**
 * Invented homes for development, tests and demos. Nothing here is a real listing:
 * the streets, shops, prices and flood zones are generated, and every source says so.
 */
const SOURCE = 'Sample data (not real listings)';
const METROS = [
  { city: 'San Jose', state: 'CA', zip: '95100', lat: 37.32, lng: -121.9, sale: 1_250_000, rent: 3600 },
  { city: 'Austin', state: 'TX', zip: '78700', lat: 30.29, lng: -97.74, sale: 560_000, rent: 2200 },
  { city: 'Chicago', state: 'IL', zip: '60600', lat: 41.9, lng: -87.68, sale: 390_000, rent: 2300 },
] as const;
const LANDMARKS: (Point & { match: RegExp; matched: string; city: string; state: string; zip: string })[] = [
  { match: /palo alto/i, matched: 'Palo Alto, CA', city: 'Palo Alto', state: 'CA', zip: '94301', lat: 37.4443, lng: -122.1598 },
  ...METROS.map((m) => ({ match: new RegExp(m.city, 'i'), matched: `${m.city}, ${m.state}`, city: m.city, state: m.state, zip: m.zip, lat: m.lat, lng: m.lng })),
];
const TYPES = ['Single Family', 'Single Family', 'Condo', 'Townhouse', 'Multi-Family'] as const;
const STREETS = ['Example Ave', 'Placeholder Ln', 'Sample St', 'Demo Ct', 'Fixture Way', 'Mock Blvd'] as const;

/** Mulberry32: small, seeded and repeatable. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function homesFor(index: number, type: ListingType): Home[] {
  const metro = METROS[index]!;
  const next = random(index * 100 + (type === 'sale' ? 1 : 2));
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  return Array.from({ length: 60 }, (_, i) => {
    const property_type = pick(TYPES);
    const bedrooms = property_type === 'Condo' ? 1 + Math.floor(next() * 3) : 2 + Math.floor(next() * 4);
    const square_feet = Math.round((450 + bedrooms * 380 + next() * 500) / 10) * 10;
    const base = type === 'sale' ? metro.sale : metro.rent;
    const step = type === 'sale' ? 5000 : 25;
    const price = Math.round((base * (0.35 + bedrooms * 0.2) * (0.75 + next() * 0.6)) / step) * step;
    const shared = property_type === 'Condo' || property_type === 'Townhouse';
    const garage = next();
    const address = `${100 + i * 7} ${pick(STREETS)}`;
    return {
      id: `sample-${metro.state.toLowerCase()}-${type}-${i + 1}`,
      address: `${address}, ${metro.city}, ${metro.state} ${metro.zip}`,
      city: metro.city,
      state: metro.state,
      zip: metro.zip,
      lat: metro.lat + (next() - 0.5) * 0.14,
      lng: metro.lng + (next() - 0.5) * 0.18,
      listing_type: type,
      price,
      property_type,
      bedrooms,
      bathrooms: Math.max(1, Math.round((bedrooms - 0.5) * 2 * (0.6 + next() * 0.4)) / 2),
      square_feet,
      lot_square_feet: shared ? null : Math.round((3000 + next() * 6000) / 100) * 100,
      year_built: 1925 + Math.floor(next() * 100),
      hoa_fee: shared ? 150 + Math.round(next() * 45) * 10 : null,
      days_on_market: 1 + Math.floor(next() * 90),
      features: garage > 0.8 ? {} : { garage: garage < 0.55 },
      agent: { name: 'Sample Agent', office: 'Sample Realty', phone: null },
      last_seen: null,
      url: null,
      source: SOURCE,
    };
  });
}

export class SampleListings implements ListingProvider {
  async load(area: Area, type: ListingType): Promise<AreaListings> {
    const index = METROS.findIndex((m) =>
      area.zip ? m.zip === area.zip : m.city.toLowerCase() === area.city?.toLowerCase() && m.state === area.state?.toUpperCase(),
    );
    if (index < 0) {
      throw new UserFacingError('This server is running on sample data, which only covers San Jose CA, Austin TX and Chicago IL. Ask the user to pick one of those.');
    }
    const homes = homesFor(index, type);
    return { homes, total_available: homes.length, fetched_at: '2026-01-01T00:00:00.000Z', sample: true, source: SOURCE };
  }

  async record(): Promise<Home | null> {
    return null;
  }
}

/** Sample homes are the only street addresses the sample geocoder knows. */
function sampleHomeAt(address: string): Home | undefined {
  const wanted = address.toLowerCase();
  return METROS.flatMap((_, i) => homesFor(i, 'sale')).find(
    (h) => wanted.startsWith(`${h.address.split(',')[0]!.toLowerCase()},`) && wanted.includes(h.city.toLowerCase()),
  );
}

function placesFor(category: PlaceCategory): Place[] {
  const seed = PLACE_CATEGORIES.indexOf(category);
  const label = category.replace('_', ' ');
  return METROS.flatMap((metro, m) => {
    const next = random(9000 + seed * 10 + m);
    return Array.from({ length: 24 }, (_, i) => ({
      name: `Sample ${label} ${i + 1}`,
      lat: metro.lat + (next() - 0.5) * 0.16,
      lng: metro.lng + (next() - 0.5) * 0.2,
    }));
  });
}

export function sampleServices(): Services {
  return {
    geocoder: {
      source: SOURCE,
      locate: async (address) => {
        const home = sampleHomeAt(address);
        if (home) {
          const { lat, lng, city, state, zip } = home;
          return { lat, lng, city, state, zip, matched: home.address, precision: 'address' };
        }
        if (/^\d/.test(address)) return null;
        const hit = LANDMARKS.find((l) => l.match.test(address));
        if (!hit) return null;
        const { match: _, ...place } = hit;
        return { ...place, precision: 'area' };
      },
    },
    places: { source: SOURCE, find: async (category) => placesFor(category) },
    routing: {
      source: SOURCE,
      driveMinutes: async (origins, destination) => origins.map((o) => 4 + (milesBetween(o, destination) * 1.3 * 60) / 38),
    },
    flood: {
      source: SOURCE,
      zone: async (p) => {
        const high = Math.abs(Math.round(p.lat * 1e4) + Math.round(p.lng * 1e4)) % 8 === 0;
        return high ? { zone: 'AE', risk: 'high' } : { zone: 'X', risk: 'not_high' };
      },
    },
    fire: {
      source: SOURCE,
      zone: async ({ lat, lng, state }) => {
        if (state !== 'CA') return null;
        return Math.abs(Math.round(lat * 1e4) - Math.round(lng * 1e4)) % 7 === 0 ? 'High' : 'none';
      },
    },
  };
}
