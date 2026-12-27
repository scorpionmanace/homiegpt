import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeArea } from '../../src/providers/listings.js';
import { cityName, RentCastProvider, toHome, type RentCastRecord } from '../../src/providers/rentcast.js';
import { FileStore, HOUR } from '../../src/providers/store.js';

const record: RentCastRecord = {
  id: 'r1', formattedAddress: '1 Real St, San Jose, CA 95123', city: 'San Jose', state: 'CA', zipCode: '95123',
  latitude: 37.2, longitude: -121.8, propertyType: 'Condo', bedrooms: 2, bathrooms: 1, squareFootage: 900, price: 700000,
  hoa: { fee: 400 }, daysOnMarket: 3, listingAgent: { name: 'A' }, listingOffice: { name: 'O', phone: '555' },
};
const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), init);

let store: FileStore;
let clock: number;
beforeEach(async () => {
  clock = Date.parse('2026-12-26T00:00:00Z');
  store = new FileStore(await mkdtemp(join(tmpdir(), 'hg-')), () => clock);
});
const provider = (doFetch: unknown, monthlyLimit = 45) =>
  new RentCastProvider({ apiKey: 'secret', store, monthlyLimit, fetch: doFetch as typeof fetch, now: () => new Date(clock) });

describe('RentCastProvider', () => {
  it('requests a city with the key in a header, not the URL', async () => {
    const full = Array.from({ length: 498 }, (_, i) => ({ ...record, id: `r${i}` }));
    const f = vi.fn(async () => json([...full, { ...record, propertyType: 'Land' }, { ...record, latitude: undefined }], { headers: { 'X-Total-Count': '812' } }));
    const area = await provider(f).load({ city: 'san jose', state: 'ca' }, 'sale');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/v1/listings/sale?');
    expect(url).toContain('city=San+Jose&state=CA');
    expect(url).not.toContain('secret');
    expect(init.headers).toMatchObject({ 'X-Api-Key': 'secret' });
    expect(area).toMatchObject({ total_available: 812, sample: false });
    expect(area.homes).toHaveLength(498);
  });
  it('does not call an area partial only because land was left out', async () => {
    const f = async () => json([record, { ...record, propertyType: 'Land' }], { headers: { 'X-Total-Count': '2' } });
    expect(await provider(f).load({ zip: '95123' }, 'sale')).toMatchObject({ total_available: 1 });
  });
  it('saves most of the budget for searches', async () => {
    const f = vi.fn(async () => json([record]));
    const p = provider(f, 6);
    await p.record('1 A St');
    await p.record('2 A St');
    await expect(p.record('3 A St')).rejects.toThrow('used its listing requests');
    await expect(p.load({ zip: '95123' }, 'sale')).resolves.toBeTruthy();
  });
  it('uses the long-term rental endpoint and ZIP codes', async () => {
    const f = vi.fn(async () => json([]));
    const area = await provider(f).load({ zip: '95123' }, 'rent');
    expect((f.mock.calls[0] as unknown[])[0]).toMatch(/listings\/rental\/long-term\?.*zipCode=95123/);
    expect(area.total_available).toBe(0);
  });
  it('caches an area for 24 hours', async () => {
    const f = vi.fn(async () => json([record]));
    const p = provider(f);
    await p.load({ zip: '95123' }, 'sale');
    await p.load({ zip: '95123' }, 'sale');
    expect(f).toHaveBeenCalledTimes(1);
    clock += 25 * HOUR;
    await p.load({ zip: '95123' }, 'sale');
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('shares one request between simultaneous searches', async () => {
    const f = vi.fn(async () => json([record]));
    const p = provider(f);
    await Promise.all([p.load({ zip: '95123' }, 'sale'), p.load({ zip: '95123' }, 'sale')]);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('stops at the monthly limit even under concurrency, and starts again next month', async () => {
    const f = vi.fn(async () => json([record]));
    const p = provider(f, 2);
    const results = await Promise.allSettled(['1', '2', '3', '4'].map((zip) => p.load({ zip }, 'sale')));
    expect(f).toHaveBeenCalledTimes(2);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(2);
    await expect(p.load({ zip: '9' }, 'sale')).rejects.toThrow('used its listing requests');
    clock = Date.parse('2027-01-02T00:00:00Z');
    await expect(p.load({ zip: '9' }, 'sale')).resolves.toBeTruthy();
  });
  it('treats 404 as no homes', async () => {
    const f = async () => json({}, { status: 404 });
    expect((await provider(f).load({ zip: '1' }, 'sale')).homes).toEqual([]);
    expect(await provider(f).record('1 Nowhere')).toBeNull();
  });
  it.each([[401, 'API key'], [429, 'rate limiting'], [500, 'returned an error (500)']])('explains a %s', async (status, message) => {
    await expect(provider(async () => json({}, { status })).load({ zip: '1' }, 'sale')).rejects.toThrow(message);
  });
  it('explains a network failure', async () => {
    await expect(provider(async () => { throw new Error('ECONNRESET secret'); }).load({ zip: '1' }, 'sale')).rejects.toThrow("didn't respond");
  });
  it('never marks a property record as available, and drops owner details', async () => {
    const f = async () => json([{ ...record, price: undefined, features: { garage: true, pool: 'odd' }, owner: { names: ['Private Person'] } }]);
    const home = await provider(f).record('1 Real St');
    expect(home).toMatchObject({ listing_type: null, price: null, features: { garage: true } });
    expect(JSON.stringify(home)).not.toContain('Private Person');
  });
});

it('maps missing facts to null', () => {
  const home = toHome({ id: 'x', formattedAddress: 'a', city: 'c', state: 's', zipCode: 'z', latitude: 1, longitude: 2 }, 'sale');
  expect(home).toMatchObject({ price: null, hoa_fee: null, bedrooms: null, agent: null, features: {} });
  expect(toHome({ ...record, listingAgent: undefined }, 'sale').agent).toEqual({ name: null, office: 'O', phone: '555' });
});

it('names areas', () => {
  expect(describeArea({ zip: '95123' })).toBe('95123');
  expect(describeArea({ city: 'Austin', state: 'TX' })).toBe('Austin, TX');
});

it.each([['san jose', 'San Jose'], ['SAN JOSE', 'San Jose'], ['McKinney', 'McKinney'], [' winston-salem ', 'Winston-Salem']])('fixes the case of "%s"', (raw, name) => {
  expect(cityName(raw)).toBe(name);
});

it('prunes only old entries', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hg-'));
  let now = Date.now();
  const s = new FileStore(dir, () => now);
  await s.set('old', 1);
  await s.prune(HOUR);
  expect(await s.get('old')).toBe(1);
  now += 2 * HOUR;
  await s.prune(HOUR);
  expect(await s.get('old')).toBeNull();
  await new FileStore(join(dir, 'missing')).prune(1);
});
