import { describe, expect, it, vi } from 'vitest';
import { ZONE_CHECK_LIMIT, rankHomes } from '../../src/core/search.js';
import { criterionSchema, type Criterion } from '../../src/core/types.js';
import { home, maxPrice, services } from '../helpers.js';

const beds = (min: number, importance: 'must' | 'nice' = 'must'): Criterion => ({ label: `${min}+ beds`, kind: 'listing_field', field: 'bedrooms', min, importance });
const work: Criterion = { label: 'Work', kind: 'commute', to_address: 'Palo Alto', max_minutes: 25, importance: 'must' };
const ids = (r: { ranked: { home: { id: string } }[] }) => r.ranked.map((e) => e.home.id);

describe('rankHomes', () => {
  it('drops homes that miss a must-have but keeps unknowns', async () => {
    const homes = [home({ id: 'dear', price: 2000 }), home({ id: 'fits', price: 900 }), home({ id: 'unknown', price: null })];
    expect(ids(await rankHomes(homes, [maxPrice(1000)], services()))).toEqual(['fits', 'unknown']);
  });
  it('ranks nice-to-haves above price, and price above id', async () => {
    const homes = [home({ id: 'cheap', price: 1, bedrooms: 1 }), home({ id: 'b', price: 5, bedrooms: 4 }), home({ id: 'a', price: 5, bedrooms: 4 })];
    expect(ids(await rankHomes(homes, [beds(3, 'nice')], services()))).toEqual(['a', 'b', 'cheap']);
  });
  it('prefers an unknown nice-to-have over a missed one', async () => {
    const homes = [home({ id: 'missed', price: 1, bedrooms: 1 }), home({ id: 'unknown', price: 9, bedrooms: null })];
    expect(ids(await rankHomes(homes, [beds(3, 'nice')], services()))).toEqual(['unknown', 'missed']);
  });
  it('applies a distance limit, and spares the homes outside it the drive-time lookup', async () => {
    const near: Criterion = { label: 'Near work', kind: 'distance', to_address: 'Palo Alto', max_miles: 10, importance: 'must' };
    const driveMinutes = vi.fn(async (o: unknown[]) => o.map(() => 20));
    const homes = [home({ id: 'far', lat: 38 }), home({ id: 'near', lat: 37.4, lng: -122.1 })];
    const r = await rankHomes(homes, [near, work], services({ routing: { source: 'r', driveMinutes } }));
    expect(ids(r)).toEqual(['near']);
    expect(driveMinutes.mock.calls[0]![0]).toHaveLength(1);
    expect(r.exclusions).toMatchObject([{ label: 'Near work', missed_by: 1 }]);
  });
  it.each(criterionSchema.shape.kind.options)('keeps a %s need, so a new kind is never dropped', async (kind) => {
    const every = { label: 'x', kind, importance: 'nice', field: 'price', max: 9e9, feature: 'pool', category: 'park', max_miles: 1, to_address: 'Palo Alto', max_minutes: 9 } as Criterion;
    expect((await rankHomes([home()], [every], services())).ranked[0]!.checks).toHaveLength(1);
  });
  it('says which must-have to relax', async () => {
    const homes = [home({ id: '1', price: 9, bedrooms: 4 }), home({ id: '2', price: 9, bedrooms: 4 }), home({ id: '3', price: 9, bedrooms: 1 }), home({ id: '4', price: 1, bedrooms: 1 })];
    const r = await rankHomes(homes, [beds(3), maxPrice(5)], services());
    expect(r.ranked).toEqual([]);
    expect(r.exclusions).toEqual([
      { label: 'Under $5', missed_by: 3, only_reason_for: 2 },
      { label: '3+ beds', missed_by: 2, only_reason_for: 1 },
    ]);
  });
  it('does not spend routing calls on homes that already failed', async () => {
    const driveMinutes = vi.fn(async (o: unknown[]) => o.map(() => 10));
    await rankHomes([home({ id: 'a', price: 9 }), home({ id: 'b', price: 1 })], [maxPrice(5), work], services({ routing: { source: 'r', driveMinutes } }));
    expect(driveMinutes).toHaveBeenCalledTimes(1);
    expect(driveMinutes.mock.calls[0]![0]).toHaveLength(1);
  });
  it('checks the commute of every home, not just the cheapest', async () => {
    const homes = Array.from({ length: 200 }, (_, i) => home({ id: `h${i}`, price: 1000 + i, lat: i }));
    const driveMinutes = async (o: { lat: number }[]) => o.map((p) => (p.lat >= 100 ? 10 : 90));
    const r = await rankHomes(homes, [work], services({ routing: { source: 'r', driveMinutes } }));
    expect(r.ranked).toHaveLength(100);
  });
  it('limits flood lookups, but keeps the other homes and says they were not checked', async () => {
    const zone = vi.fn(async () => ({ zone: 'X', risk: 'not_high' as const }));
    const homes = Array.from({ length: ZONE_CHECK_LIMIT + 5 }, (_, i) => home({ id: `h${i}`, price: 100 - i }));
    const flood: Criterion = { label: 'Dry', kind: 'flood_zone', importance: 'must' };
    const fire: Criterion = { label: 'Fire', kind: 'fire_zone', importance: 'nice' };
    const r = await rankHomes(homes, [flood, fire], services({ flood: { source: 'f', zone } }));
    expect(zone).toHaveBeenCalledTimes(ZONE_CHECK_LIMIT);
    expect(r.ranked).toHaveLength(homes.length);
    expect(r.ranked[0]!.home.price).toBe(100 - (homes.length - 1));
    expect(r.ranked.at(-1)!.checks[0]).toMatchObject({ status: 'unknown', evidence: expect.stringContaining('Not checked') });
    expect(r.ranked.at(-1)!.checks[1]).toMatchObject({ status: 'unknown', source: 'Test fire' });
    expect(r.notes[0]).toContain(`best ${ZONE_CHECK_LIMIT} of ${homes.length}`);
  });
  it('counts two needs with the same label separately, and keeps the order given', async () => {
    const r = await rankHomes([home({ price: 9, bedrooms: 4 })], [{ ...work, label: 'x' }, { ...maxPrice(5), label: 'x' }], services());
    expect(r.exclusions).toEqual([{ label: 'x', missed_by: 1, only_reason_for: 1 }]);
    const ok = await rankHomes([home()], [work, maxPrice(5e6)], services());
    expect(ok.ranked[0]!.checks.map((c) => c.label)).toEqual(['Work', 'Under $5000000']);
  });
  it('excludes homes that fail only a deep check', async () => {
    const r = await rankHomes([home()], [work], services({ routing: { source: 'r', driveMinutes: async () => [90] } }));
    expect(r.exclusions).toEqual([{ label: 'Work', missed_by: 1, only_reason_for: 1 }]);
  });
});
