import { describe, expect, it, vi } from 'vitest';
import { asStated, evaluate, formatField } from '../../src/core/criteria.js';
import { criterionSchema, type Criterion, type FloodZone } from '../../src/core/types.js';
import { home, maxPrice, services } from '../helpers.js';

const only = async (h: Parameters<typeof home>[0], c: Criterion, s = services()) =>
  (await evaluate([home(h)], [c], s))[0]!.checks[0]!;

describe('criterion schema', () => {
  const base = { label: 'x', importance: 'must' };
  it.each([
    [{ ...base, kind: 'listing_field' }, 'needs a field'],
    [{ ...base, kind: 'listing_field', field: 'price' }, 'needs min or max'],
    [{ ...base, kind: 'listing_field', field: 'price', min: 5, max: 1 }, 'min is greater'],
    [{ ...base, kind: 'listing_field', field: 'property_type' }, 'needs one_of'],
    [{ ...base, kind: 'feature' }, 'needs a feature name'],
    [{ ...base, kind: 'near_place', category: 'park' }, 'max_miles'],
    [{ ...base, kind: 'near_place', category: 'park', max_miles: 30 }, 'up to 25 miles'],
    [{ ...base, kind: 'distance', max_miles: 2 }, 'to_address'],
    [{ ...base, kind: 'distance', to_address: 'Palo Alto' }, 'max_miles'],
    [{ ...base, kind: 'commute', to_address: 'Palo Alto' }, 'max_minutes'],
  ])('rejects an incomplete criterion %#', (input, message) => {
    const result = criterionSchema.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.message).join()).toContain(message);
  });
  it('accepts zero as a bound', () => {
    expect(criterionSchema.safeParse({ ...base, kind: 'listing_field', field: 'hoa_fee', max: 0 }).success).toBe(true);
  });
});

describe('listing facts', () => {
  it('includes the boundary value', async () => {
    expect((await only({ price: 900 }, maxPrice(900))).status).toBe('met');
    expect((await only({ price: 901 }, maxPrice(900))).status).toBe('missed');
  });
  it('honours a minimum', async () => {
    const c: Criterion = { label: '3+ beds', kind: 'listing_field', field: 'bedrooms', min: 3, importance: 'must' };
    expect((await only({ bedrooms: 2 }, c)).status).toBe('missed');
    expect((await only({ bedrooms: 3 }, c)).status).toBe('met');
  });
  it('says unknown, not missed, when a fact is absent', async () => {
    const c: Criterion = { label: 'Low HOA', kind: 'listing_field', field: 'hoa_fee', max: 300, importance: 'must' };
    expect(await only({ hoa_fee: null }, c)).toMatchObject({ status: 'unknown', evidence: 'No HOA fee given' });
  });
  it('matches property types', async () => {
    const c: Criterion = { label: 'House', kind: 'listing_field', field: 'property_type', one_of: ['Single Family'], importance: 'must' };
    expect((await only({}, c)).status).toBe('met');
    expect((await only({ property_type: 'Condo' }, c)).status).toBe('missed');
  });
  it.each([
    ['price', 1250000, '$1,250,000'],
    ['hoa_fee', 300, '$300 a month HOA fee'],
    ['square_feet', 1500, '1,500 sq ft'],
    ['lot_square_feet', 5000, '5,000 sq ft lot'],
    ['year_built', 1999, 'Built in 1999'],
    ['days_on_market', 4, '4 days on market'],
    ['bedrooms', 0, 'Studio'],
    ['bedrooms', 1, '1 bedroom'],
    ['bathrooms', 2.5, '2.5 bathrooms'],
    ['bathrooms', 1, '1 bathroom'],
  ] as const)('formats %s', (field, value, text) => expect(formatField(field, value)).toBe(text));
});

describe('features', () => {
  const c: Criterion = { label: 'Garage', kind: 'feature', feature: 'garage', importance: 'nice' };
  it.each([
    [{ garage: true }, 'met'],
    [{ garage: false }, 'missed'],
    [{}, 'unknown'],
  ])('%o is %s', async (features, status) => expect((await only({ features }, c)).status).toBe(status));
});

describe('near a place', () => {
  const c: Criterion = { label: 'Groceries', kind: 'near_place', category: 'supermarket', max_miles: 0.5, importance: 'must' };
  const at = (lat: number) => services({ places: { source: 'Test map', find: async () => [{ name: 'Far', lat: 38, lng: -121.9 }, { name: 'Shop', lat, lng: -121.9 }] } });
  it('uses the nearest place', async () => {
    expect(await only({}, c, at(37.303))).toMatchObject({ status: 'met', evidence: '0.2 miles to Shop, in a straight line (limit: 0.5)' });
    expect((await only({}, c, at(37.32))).status).toBe('missed');
  });
  it('says nothing is mapped rather than nothing exists', async () => {
    expect((await only({}, c)).evidence).toBe('No supermarket mapped within 0.5 miles');
  });
});

describe('distance to an address', () => {
  const c: Criterion = { label: 'Near work', kind: 'distance', to_address: 'Work St', max_miles: 1.5, importance: 'must' };
  // The home is at 37.3, -121.9. A hundredth of a degree of latitude is 0.69 miles.
  const at = (lat: number, precision: 'address' | 'area' = 'address') =>
    services({ geocoder: { source: 'g', locate: async () => ({ lat, lng: -121.9, matched: '1 WORK ST', city: '', state: 'CA', zip: '', precision }) } });
  it.each([
    [37.31, 'met', '0.7 mi'],
    [37.3223, 'met', '1.5 mi'], // 1.54 miles reads as 1.5, so it must not miss a limit of 1.5
    [37.323, 'missed', '1.6 mi'],
  ] as const)('to latitude %s is %s', async (lat, status, short) => expect(await only({}, c, at(lat))).toMatchObject({ status, short, topic: 'distance', source: 'g' }));
  it('says how it measured, and from where', async () => {
    expect((await only({}, c, at(37.31))).evidence).toBe('0.7 miles to 1 WORK ST, in a straight line (limit: 1.5)');
    expect((await only({}, c, at(37.31, 'area'))).evidence).toContain('to the center of 1 WORK ST');
  });
  it('does not use the center of a street in place of a house number', async () => {
    const exact = { ...c, to_address: '99999 Work St' };
    expect(await only({}, exact, at(37.31, 'area'))).toMatchObject({ status: 'unknown', evidence: 'Found 1 WORK ST, but not that exact address' });
    expect((await only({}, exact, at(37.31))).status).toBe('met');
    expect((await only({}, { ...c, to_address: '3rd Street Promenade' }, at(37.31, 'area'))).status).toBe('met');
  });
  it('is unknown when the address is not found, or the lookup fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const geocoder = (locate: () => Promise<null>) => services({ geocoder: { source: 'g', locate } });
    expect(await only({}, c, geocoder(async () => null))).toMatchObject({ status: 'unknown', evidence: 'Couldn\'t find "Work St"' });
    expect(await only({}, c, geocoder(async () => { throw new Error('down'); }))).toMatchObject({ status: 'unknown', source: 'g' });
    log.mockRestore();
  });
});

describe('asStated', () => {
  const sent = (label: string, more: Partial<Criterion> = {}): Criterion => ({ label, kind: 'commute', to_address: '2795 Augustine Dr', max_minutes: 5, importance: 'must', ...more });
  it.each([
    ['Within 1.5 miles of Amazon', 1.5],
    ['2-mile radius of work', 2],
    ['.5 mi from the station', 0.5],
  ])('checks miles when the user said "%s"', (label, max_miles) => {
    expect(asStated(sent(label))).toEqual({ label, kind: 'distance', to_address: '2795 Augustine Dr', max_miles, importance: 'must' });
    expect(asStated(sent(label, { kind: 'unverifiable' })).kind).toBe('distance');
  });
  it.each([
    sent('35 minutes to Palo Alto'),
    sent('30 min or 20 miles to work'),
    sent('Close to work'),
    sent('Within 500 miles'),
    sent('1 mile from a lake', { kind: 'unverifiable', to_address: undefined }),
    sent('Shop within 1 mile', { kind: 'near_place', category: 'supermarket', max_miles: 1 }),
  ])('leaves other needs alone: $label', (c) => expect(asStated(c)).toBe(c));
});

describe('commute', () => {
  const c: Criterion = { label: 'Work', kind: 'commute', to_address: 'Palo Alto', max_minutes: 25, importance: 'must' };
  const takes = (m: number | null) => services({ routing: { source: 'r', driveMinutes: async () => [m] } });
  it.each([
    [25, 'met'],
    [25.1, 'missed'],
    [null, 'unknown'],
  ])('%s minutes is %s', async (m, status) => expect((await only({}, c, takes(m))).status).toBe(status));
  it('is unknown when the destination is not found', async () => {
    const s = services({ geocoder: { source: 'g', locate: async () => null } });
    expect((await only({}, c, s)).evidence).toBe('Couldn\'t find "Palo Alto"');
  });
});

describe('flood zone', () => {
  const c: Criterion = { label: 'No flood risk', kind: 'flood_zone', importance: 'must' };
  const zone = (z: FloodZone | null) => services({ flood: { source: 'f', zone: async () => z } });
  it.each([
    [{ zone: 'AE', risk: 'high' }, 'missed'],
    [{ zone: 'X', risk: 'not_high' }, 'met'],
    [{ zone: 'D', risk: 'undetermined' }, 'unknown'],
    [null, 'unknown'],
  ] as [FloodZone | null, string][])('%o is %s', async (z, status) => expect((await only({}, c, zone(z))).status).toBe(status));
  it('keeps results in order across batches when some lookups fail', async () => {
    const homes = Array.from({ length: 12 }, (_, i) => home({ id: `h${i}`, lat: i }));
    const flood = { source: 'f', zone: async (p: { lat: number }) => { if (p.lat === 7) throw new Error('down'); return { zone: `Z${p.lat}`, risk: 'not_high' as const }; } };
    const out = await evaluate(homes, [c], services({ flood }));
    expect(out[11]!.checks[0]!.evidence).toContain('Z11');
    expect(out[7]!.checks[0]!.status).toBe('unknown');
  });
});

describe('anything else', () => {
  it('is unknown, with a question', async () => {
    const c: Criterion = { label: 'Natural light', kind: 'unverifiable', importance: 'must' };
    expect(await only({}, c)).toMatchObject({ status: 'unknown', evidence: expect.stringContaining('Natural light') });
    expect((await only({}, { ...c, question: 'Which way does it face?' })).evidence).toBe('Not in the data. Ask: Which way does it face?');
  });
});

describe('failing services', () => {
  it('give unknowns, not errors', async () => {
    const down = vi.fn().mockRejectedValue(new Error('down'));
    const s = services({ places: { source: 'p', find: down }, routing: { source: 'r', driveMinutes: down } });
    const near: Criterion = { label: 'a', kind: 'near_place', category: 'park', max_miles: 1, importance: 'must' };
    const commute: Criterion = { label: 'b', kind: 'commute', to_address: 'xyz', max_minutes: 9, importance: 'must' };
    const [e] = await evaluate([home()], [near, commute], s);
    expect(e!.checks.map((k) => k.status)).toEqual(['unknown', 'unknown']);
  });
  it('are not called for an empty list', async () => {
    expect(await evaluate([], [maxPrice(1)], services())).toEqual([]);
  });
});

it('gives each check a topic and a short value', async () => {
  const field = (f: string, min = 0) => ({ label: f, kind: 'listing_field', field: f, min, importance: 'nice' }) as Criterion;
  const h = { bedrooms: 0, bathrooms: 2.5, hoa_fee: 300, year_built: 1980, days_on_market: 1, lot_square_feet: 5000, square_feet: 1500 };
  const [e] = await evaluate([home(h)], [...Object.keys(h).map((f) => field(f)), { label: 'x', kind: 'feature', feature: 'pool', importance: 'nice' }, { label: 'y', kind: 'commute', to_address: 'Z', max_minutes: 30, importance: 'nice' }], services());
  expect(e!.checks.map((c) => [c.topic, c.short])).toEqual([
    ['bedrooms', 'Studio'], ['bathrooms', '2.5 ba'], ['hoa_fee', '$300/mo'], ['year_built', '1980'], ['days_on_market', '1 day'], ['lot_square_feet', '5,000 sq ft'], ['square_feet', '1,500 sq ft'], ['pool', undefined], ['commute', '20 min'],
  ]);
});

describe('fire zone', () => {
  const c: Criterion = { label: 'Low fire risk', kind: 'fire_zone', importance: 'nice' };
  it.each([['Very High', 'missed'], ['High', 'missed'], ['Moderate', 'met'], ['none', 'met'], ['unmapped', 'unknown'], [null, 'unknown']] as const)('%s is %s', async (zone, status) =>
    expect((await only({}, c, services({ fire: { source: 'f', zone: async () => zone } }))).status).toBe(status));
  it('is unknown when the map is down', async () => {
    const fire = { source: 'f', zone: async () => { throw new Error('down'); } };
    expect(await only({}, c, services({ fire }))).toMatchObject({ status: 'unknown', source: 'f', evidence: expect.stringContaining("Couldn't") });
  });
});

it('logs which data source failed, without the address', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const down = async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); };
  const c: Criterion = { label: 'Groceries', kind: 'near_place', category: 'supermarket', max_miles: 1, importance: 'nice' };
  expect((await only({}, c, services({ places: { source: 'Test places', find: down } }))).status).toBe('unknown');
  expect(log.mock.calls).toEqual([['Data source failed: Test places: fetch failed (ECONNRESET)']]);
  log.mockRestore();
});

it('looks around each city, not at everything between them', async () => {
  const boxes: { south: number; north: number; west: number; east: number }[] = [];
  const places = { source: 'p', find: async (_: string, box: (typeof boxes)[number]) => { boxes.push(box); return [{ lat: box.south + 0.02, lng: box.west + 0.02, name: 'Shop' }]; } };
  const c: Criterion = { label: 'Groceries', kind: 'near_place', category: 'supermarket', max_miles: 5, importance: 'nice' };
  const homes = [home({ id: 'sj1', lat: 37.33, lng: -121.89 }), home({ id: 'austin', lat: 30.27, lng: -97.74 }), home({ id: 'sj2', lat: 37.35, lng: -121.9 })];
  const out = await evaluate(homes, [c], services({ places }));
  expect(boxes).toHaveLength(2);
  for (const b of boxes) expect(Math.max(b.north - b.south, b.east - b.west)).toBeLessThan(1);
  expect(out.map((e) => e.home.id)).toEqual(['sj1', 'austin', 'sj2']);
  expect(out.every((e) => e.checks[0]!.status !== 'unknown')).toBe(true);
});

it('keeps the answers for one city when the lookup for another fails', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const places = { source: 'p', find: async (_: string, box: { south: number; west: number }) => { if (box.west > -100) throw new Error('busy'); return [{ lat: 37.33, lng: -121.89, name: 'Shop' }]; } };
  const c: Criterion = { label: 'Groceries', kind: 'near_place', category: 'supermarket', max_miles: 5, importance: 'nice' };
  const out = await evaluate([home({ id: 'austin', lat: 30.27, lng: -97.74 }), home({ id: 'sj', lat: 37.33, lng: -121.89 })], [c], services({ places }));
  expect(out.map((e) => [e.home.id, e.checks[0]!.status])).toEqual([['austin', 'unknown'], ['sj', 'met']]);
  log.mockRestore();
});
