import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Criterion, Home, Services } from '../../src/core/types.js';
import type { ListingProvider } from '../../src/providers/listings.js';
import { FileStore } from '../../src/providers/store.js';
import { HomeService } from '../../src/server/service.js';
import { home, maxPrice, services } from '../helpers.js';

let store: FileStore;
beforeEach(async () => { store = new FileStore(await mkdtemp(join(tmpdir(), 'hg-'))); });
const provider = (homes: Home[], extra: { total?: number; record?: ListingProvider['record'] } = {}): ListingProvider => ({
  load: async () => ({ homes, total_available: extra.total ?? homes.length, fetched_at: 't', sample: false, source: 's' }),
  record: extra.record ?? (async () => null),
});
const make = (homes: Home[], extra = {}, s: Services = services()) => new HomeService(provider(homes, extra), s, store);
const sj = { city: 'San Jose', state: 'CA', listing_type: 'sale' as const };
const at = (precision: 'address' | 'area') =>
  services({ geocoder: { locate: async (a) => ({ lat: 37.4, lng: -122.1, matched: a, city: 'Palo Alto', state: 'CA', zip: '94301', precision }) } });
const light: Criterion = { label: 'Natural light', kind: 'unverifiable', importance: 'nice', question: 'Which way does it face?' };

describe('search', () => {
  it('asks for a place when there is none', async () => {
    await expect(make([]).search({ listing_type: 'sale', criteria: [], city: 'San Jose' })).rejects.toThrow('Give a city');
  });
  it('refuses to search by who lives nearby', async () => {
    const c: Criterion = { label: 'mostly white neighborhood', kind: 'unverifiable', importance: 'must' };
    await expect(make([home()]).search({ ...sj, criteria: [c] })).rejects.toThrow('who lives nearby');
    await expect(make([home()]).check({ address: '1 Main St, X, CA', criteria: [c] })).rejects.toThrow('who lives nearby');
  });
  it('pages without overlap and says when coverage is partial', async () => {
    const homes = Array.from({ length: 12 }, (_, i) => home({ id: `h${i}`, price: i + 1 }));
    const s = make(homes, { total: 900 });
    const one = await s.search({ ...sj, criteria: [] });
    const two = await s.search({ ...sj, criteria: [], offset: 5 });
    const ids = (r: typeof one) => (r.data.homes as { home: Home }[]).map((e) => e.home.id);
    expect(ids(one)).toEqual(['h0', 'h1', 'h2', 'h3', 'h4']);
    expect(ids(two)[0]).toBe('h5');
    expect(two.data.search_id).toBe(one.data.search_id);
    expect(two.text).toContain('showing 6 to 10');
    expect(one.text).toContain('12 of 900 homes');
  });
  it('says so when a place returns nothing', async () => {
    expect((await make([]).search({ ...sj, criteria: [] })).text).toContain('Check the spelling');
  });
  it('can show any home it can page to, and still knows the full count', async () => {
    const s = make(Array.from({ length: 300 }, (_, i) => home({ id: `h${i}`, price: i + 1 })));
    const last = await s.search({ ...sj, criteria: [], offset: 190, limit: 10 });
    const search_id = last.data.search_id as string;
    const id = (last.data.homes as { home: Home }[]).at(-1)!.home.id;
    expect(await s.show({ search_id, home_ids: [id] })).toMatchObject({ data: { total_matches: 300 } });
    await expect(s.search({ ...sj, criteria: [], offset: 191 })).rejects.toThrow();
  });
  it('gives different searches different ids', async () => {
    const s = make([home()]);
    const a = await s.search({ ...sj, criteria: [maxPrice(5e6)] });
    const b = await s.search({ ...sj, criteria: [maxPrice(4e6)] });
    expect(a.data.search_id).not.toBe(b.data.search_id);
  });
  it('says what to relax when nothing fits', async () => {
    const r = await make([home(), home({ id: 'h2' })]).search({ zip: '95123', listing_type: 'rent', criteria: [maxPrice(10)] });
    expect(r.text).toContain('Homes to rent in 95123: 0 of 2 homes fit');
    expect(r.text).toContain('"Under $10" (2 homes miss it)');
    expect(r.text).not.toContain('Call show_homes');
  });
});

describe('details', () => {
  it('lists every known fact and what to ask', async () => {
    const full = home({ hoa_fee: 250, last_seen: '2026-12-20T00:00:00Z', agent: { name: 'Ann', office: null, phone: '555' } });
    const s = make([full]);
    const id = (await s.search({ ...sj, criteria: [light] })).data.search_id as string;
    const { text } = await s.details({ search_id: id, home_id: 'h1' });
    for (const part of ['Built in 1980', 'Lot: 5,000', 'HOA fee: $250', '10 days', '2026-12-20', 'Listed by Ann, 555', 'Which way does it face?']) expect(text).toContain(part);
    await expect(s.details({ search_id: id, home_id: 'nope' })).rejects.toThrow('nope');
  });
  it('leaves out what is unknown', async () => {
    const s = make([home({ year_built: null, lot_square_feet: null, days_on_market: null })]);
    const id = (await s.search({ ...sj, criteria: [] })).data.search_id as string;
    expect((await s.details({ search_id: id, home_id: 'h1' })).text).not.toMatch(/Built|Lot|Listed|Questions/);
  });
});

describe('check any address', () => {
  const address = '9 Elm St, Palo Alto, CA';
  it('says availability is not confirmed, and credits the user for their facts', async () => {
    const r = await make([], {}, at('address')).check({ address, criteria: [maxPrice(900), light], known_facts: { price: 800 } });
    expect(r.text).toContain('Availability is not confirmed');
    expect(r.data).toMatchObject({ availability_confirmed: false, sample: false });
    expect((r.data.checks as object[])[0]).toMatchObject({ status: 'met', source: 'Provided by the user' });
  });
  it('uses a property record when there is one', async () => {
    const record = async () => home({ id: 'rec', listing_type: null, price: null });
    const r = await make([], { record }).check({ address, criteria: [{ label: '3 beds', kind: 'listing_field', field: 'bedrooms', min: 3, importance: 'must' }] });
    expect((r.data.checks as object[])[0]).toMatchObject({ status: 'met', source: 'Test listings' });
  });
  it('still works when the record lookup fails', async () => {
    const record = async () => { throw new Error('budget'); };
    expect((await make([], { record }, at('address')).check({ address, criteria: [light] })).text).toContain(address);
  });
  it('refuses to judge a city or street as if it were a home', async () => {
    await expect(make([], {}, at('area')).check({ address, criteria: [light] })).rejects.toThrow('full street address');
  });
  it('explains an address it cannot find, and an outage', async () => {
    const none = services({ geocoder: { locate: async () => null } });
    await expect(make([], {}, none).check({ address, criteria: [light] })).rejects.toThrow('full street address');
    const down = services({ geocoder: { locate: async () => { throw new Error('x'); } } });
    await expect(make([], {}, down).check({ address, criteria: [light] })).rejects.toThrow("didn't respond");
  });
});
