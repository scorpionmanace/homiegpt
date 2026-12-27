import type { Criterion, Home, Services } from '../src/core/types.js';

export function home(overrides: Partial<Home> = {}): Home {
  return {
    id: 'h1',
    address: '1 Test St, San Jose, CA 95123',
    city: 'San Jose',
    state: 'CA',
    zip: '95123',
    lat: 37.3,
    lng: -121.9,
    listing_type: 'sale',
    price: 1_000_000,
    property_type: 'Single Family',
    bedrooms: 3,
    bathrooms: 2,
    square_feet: 1500,
    lot_square_feet: 5000,
    year_built: 1980,
    hoa_fee: null,
    days_on_market: 10,
    features: {},
    agent: null,
    last_seen: null,
    url: null,
    source: 'Test listings',
    ...overrides,
  };
}

export const maxPrice = (max: number, importance: 'must' | 'nice' = 'must'): Criterion => ({
  label: `Under $${max}`,
  kind: 'listing_field',
  field: 'price',
  max,
  importance,
});

export function services(overrides: Partial<Services> = {}): Services {
  return {
    geocoder: { source: 'Test addresses', locate: async (a) => ({ lat: 37.4, lng: -122.1, matched: a, city: 'Palo Alto', state: 'CA', zip: '94301', precision: 'area' }) },
    places: { source: 'Test map', find: async () => [] },
    routing: { source: 'Test routes', driveMinutes: async (o) => o.map(() => 20) },
    flood: { source: 'Test flood', zone: async () => ({ zone: 'X', risk: 'not_high' }) },
    fire: { source: 'Test fire', zone: async () => 'none' },
    ...overrides,
  };
}
