import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Criterion, Home, Services, EvaluatedHome } from '../../src/core/types.js';
import { NoListings, type ListingProvider } from '../../src/providers/listings.js';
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
  services({ geocoder: { source: 'g', locate: async (a) => ({ lat: 37.4, lng: -122.1, matched: a, city: 'Palo Alto', state: 'CA', zip: '94301', precision }) } });
const light: Criterion = { label: 'Natural light', kind: 'unverifiable', importance: 'nice', question: 'Which way does it face?' };

describe('search', () => {
  it('asks for a place when there is none', async () => {
    await expect(make([]).search({ listing_type: 'sale', criteria: [], city: 'San Jose' })).rejects.toThrow('Give a city');
  });
  it('refuses to search by who lives nearby', async () => {
    const c: Criterion = { label: 'mostly white neighborhood', kind: 'unverifiable', importance: 'must' };
    await expect(make([home()]).search({ ...sj, criteria: [c] })).rejects.toThrow('who lives nearby');
    await expect(make([home()]).check({ homes: [{ address: '1 Main St, X, CA' }], criteria: [c] })).rejects.toThrow('who lives nearby');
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
  it('always includes the compared homes in the full set, without sending hundreds', async () => {
    const s = make(Array.from({ length: 40 }, (_, i) => home({ id: `h${i}`, price: i + 1 })));
    const search_id = (await s.search({ ...sj, criteria: [] })).data.search_id as string;
    const all = (await s.compare({ search_id, home_ids: ['h0', 'h30'] })).meta!.all_homes as { home: Home }[];
    expect(all.map((e) => e.home.id).sort()).toEqual(['h0', 'h1', 'h2', 'h3', 'h30', 'h4']);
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

describe('check homes found elsewhere', () => {
  const address = '9 Elm St, Palo Alto, CA';
  const url = 'https://example.com/9-elm';
  const checksOf = (r: { data: Record<string, unknown> }, i = 0) => (r.data.homes as { home: Home; checks: { status: string; evidence: string }[] }[])[i]!;

  it('labels what the listing says as a claim, never as met', async () => {
    const r = await make([], {}, at('address')).check({
      homes: [{ address, url, price: 800, listing_quotes: [{ label: ' natural LIGHT', quote: 'abundant natural light' }] }],
      criteria: [maxPrice(900), light],
    });
    expect(checksOf(r).checks[0]).toMatchObject({ status: 'met', evidence: '$800, from the listing' });
    expect(checksOf(r).checks[1]).toMatchObject({ status: 'claimed', evidence: 'The listing says: “abundant natural light”', source: 'Listing text' });
    expect(r.text).toContain('Meets 1 of 2, 1 claimed by the listing');
    expect(r.text).toContain(url);
    expect(r.data).toMatchObject({ availability_confirmed: false, view: 'results' });
  });
  it('never lets a claim override something we checked', async () => {
    const work: Criterion = { label: 'Work', kind: 'commute', to_address: 'x', max_minutes: 5, importance: 'must' };
    const r = await make([], {}, at('address')).check({ homes: [{ address, price: 1, listing_quotes: [{ label: 'Work', quote: 'minutes from downtown' }, { label: 'Pool', quote: 'big pool' }] }], criteria: [work] });
    expect(checksOf(r).checks[0]!.status).toBe('missed');
    expect(r.text).toContain('no criterion has these labels: Pool');
  });
  it('shows homes that miss a must-have, but ranks them last', async () => {
    const homes = [{ address: '1 Dear St, X, CA', price: 5000 }, { address: '2 Fits St, X, CA', price: 100 }];
    const r = await make([], {}, at('address')).check({ homes, criteria: [maxPrice(900)] });
    expect([checksOf(r, 0).home.address, checksOf(r, 1).home.address]).toEqual(['2 Fits St, X, CA', '1 Dear St, X, CA']);
  });
  it('can compare and describe the homes it checked', async () => {
    const s = make([], {}, at('address'));
    const r = await s.check({ homes: [{ address, url, price: 1 }, { address: '2 Oak St, X, CA', price: 2 }], criteria: [light] });
    const search_id = r.data.search_id as string;
    const home_ids = (r.data.homes as { home: Home }[]).map((e) => e.home.id);
    const compared = await s.compare({ search_id, home_ids });
    expect(compared.data).toMatchObject({ view: 'comparison' });
    expect(compared.meta!.all_homes).toHaveLength(2);
    expect(r.text).toContain('shows text only, include the homes');
    expect((await s.details({ search_id, home_id: home_ids[0]! })).text).toContain(`Listing: ${url}`);
  });
  it('checks the homes it can find and names the ones it cannot', async () => {
    const some = services({
      geocoder: {
        source: 'g',
        locate: async (a) => {
          if (a.startsWith('3')) throw new Error('down');
          if (a.startsWith('2')) return null;
          return { lat: 1, lng: 1, matched: a, city: 'X', state: 'CA', zip: '94301', precision: a.startsWith('4') ? 'area' : 'address' };
        },
      },
    });
    const homes = ['1 A St, X, CA', '1 a st, x, ca', '2 B St, X, CA', '3 C St, X, CA', '4 D St, X, CA', '1 E St, X, CA 90210'].map((a) => ({ address: a, price: 1 }));
    const r = await make([], {}, some).check({ homes, criteria: [light] });
    expect(r.data.homes).toHaveLength(1);
    for (const part of ["Couldn't find \"2 B", "service didn't respond", "Couldn't find \"4 D", 'ZIP 94301 instead']) expect(r.text).toContain(part);
    await expect(make([], {}, some).check({ homes: [homes[2]!], criteria: [light] })).rejects.toThrow('full street address');
  });
  it('spends a record lookup only when nothing is known about the home', async () => {
    let lookups = 0;
    const record = async () => { lookups++; return home({ id: 'rec', listing_type: null, price: null }); };
    const s = make([], { record }, at('address'));
    const beds: Criterion = { label: '3 beds', kind: 'listing_field', field: 'bedrooms', min: 3, importance: 'must' };
    expect(checksOf(await s.check({ homes: [{ address }], criteria: [beds] })).checks[0]).toMatchObject({ status: 'met', evidence: '3 bedrooms', source: 'Test listings' });
    expect(checksOf(await s.check({ homes: [{ address, bedrooms: 4 }], criteria: [beds] })).checks[0]!.evidence).toBe('4 bedrooms, as given');
    await s.check({ homes: [{ address, price: 5 }], criteria: [beds] });
    expect(lookups).toBe(1);
    const broke = make([], { record: async () => { throw new Error('budget'); } }, at('address'));
    expect(checksOf(await broke.check({ homes: [{ address }], criteria: [beds] })).checks[0]!.status).toBe('unknown');
  });
});

it('looks up a destination only for the needs that use one', async () => {
  const asked: string[] = [];
  const geocoder: Services['geocoder'] = { source: 'g', locate: async (matched) => { asked.push(matched); return { lat: 37, lng: -122, matched, city: 'X', state: 'CA', zip: '', precision: 'address' }; } };
  const s = new HomeService(new NoListings(), services({ geocoder }), new FileStore(await mkdtemp(join(tmpdir(), 'hg-'))));
  await s.check({ homes: [{ address: '1 Main St, X, CA' }], criteria: [{ label: 'Quiet', kind: 'unverifiable', to_address: 'My office', importance: 'nice' }] });
  expect(asked).toEqual(['1 Main St, X, CA']);
});

it('checks the miles the user asked for, even when the assistant sends a drive time', async () => {
  // A real search from ChatGPT. The home is 1.3 miles away, and was marked as missed because of a made-up limit in minutes.
  const at: Record<string, [number, number]> = { 2795: [37.382387, -121.977482], 4268: [37.39432, -121.959409] };
  const geocoder: Services['geocoder'] = { source: 'g', locate: async (matched) => { const [lat, lng] = at[matched.split(' ')[0]!]!; return { lat, lng, matched, city: 'Santa Clara', state: 'CA', zip: '95054', precision: 'address' }; } };
  const s = new HomeService(new NoListings(), services({ geocoder }), new FileStore(await mkdtemp(join(tmpdir(), 'hg-'))));
  const r = await s.check({ homes: [{ address: '4268 Macedo Pl, Santa Clara, CA' }], criteria: [{ label: 'Within 1.5 miles of Amazon Santa Clara Square', kind: 'commute', to_address: '2795 Augustine Dr, Santa Clara, CA', max_minutes: 5, importance: 'must' }] });
  expect((r.data.homes as EvaluatedHome[])[0]!.checks[0]).toMatchObject({ status: 'met', short: '1.3 mi', topic: 'distance' });
});

it('says so when no home meets every must-have, instead of naming a best fit', async () => {
  const geocoder: Services['geocoder'] = { source: 'g', locate: async (matched) => ({ lat: matched.startsWith('1') ? 37 : 38, lng: -122, matched, city: 'X', state: 'CA', zip: '', precision: 'address' }) };
  const near = { label: 'Near work', kind: 'distance', to_address: '9 Work St', max_miles: 1.5, importance: 'must' } as const;
  const s = new HomeService(new NoListings(), services({ geocoder }), new FileStore(await mkdtemp(join(tmpdir(), 'hg-'))));
  const homes = [{ address: '1 Main St, X, CA', bedrooms: 3 }];
  const beds = { label: '3 beds', kind: 'listing_field', field: 'bedrooms', min: 3, importance: 'must' } as const;
  expect((await s.check({ homes, criteria: [beds, near] })).text).toContain('none of these homes really fits');
  // Also when the distance is the only need: checked and failed isn't the same as unconfirmed.
  for (const importance of ['must', 'nice'] as const) {
    const { text } = await s.check({ homes, criteria: [{ ...near, importance }] });
    expect(text).toContain('none of these homes really fits');
    expect(text).not.toContain('Nothing could be confirmed');
  }
  expect((await s.check({ homes: [{ address: '2 Main St, X, CA', bedrooms: 3 }], criteria: [beds, near] })).text).toContain('the best fit and why');
});

it('credits OpenStreetMap in the text too, only when its data was used', async () => {
  const address = '1 Main St, San Jose, CA';
  const s = new HomeService(new NoListings(), services({
    geocoder: { source: 'g', locate: async (matched) => ({ lat: 37.4, lng: -122.1, matched, city: 'San Jose', state: 'CA', zip: '', precision: 'address' }) },
    places: { source: 'OpenStreetMap', find: async () => [] },
  }), new FileStore(await mkdtemp(join(tmpdir(), 'hg-'))));
  const near = { label: 'Shop', kind: 'near_place', category: 'supermarket', max_miles: 1, importance: 'nice' } as const;
  const light = { label: 'Light', kind: 'unverifiable', importance: 'nice' } as const;
  const credit = '© OpenStreetMap contributors';
  const { text, data } = await s.check({ homes: [{ address }, { address: '2 Main St, San Jose, CA' }], criteria: [near] });
  expect(text).toContain(credit);
  const search_id = data.search_id as string;
  const home_ids = (data.homes as EvaluatedHome[]).map((e) => e.home.id);
  expect((await s.compare({ search_id, home_ids })).text).toContain(credit);
  expect((await s.details({ search_id, home_id: home_ids[0]! })).text).toContain(credit);
  expect((await s.check({ homes: [{ address }], criteria: [light] })).text).not.toContain('©');
});
