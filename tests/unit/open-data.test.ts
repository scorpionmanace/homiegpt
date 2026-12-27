import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CalFireZones, FemaFlood, floodRisk, OpenGeocoder, OsrmRouting, OverpassPlaces } from '../../src/providers/open-data.js';
import { FileStore } from '../../src/providers/store.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const mock = (...bodies: unknown[]) => {
  const f = vi.fn(async (_url: string, _init?: RequestInit) => json(bodies.length > 1 ? bodies.shift() : bodies[0]));
  return Object.assign(f as unknown as typeof fetch, { spy: f });
};
let store: FileStore;
beforeEach(async () => { store = new FileStore(await mkdtemp(join(tmpdir(), 'hg-'))); });

const census = { result: { addressMatches: [{ matchedAddress: '1 MAIN ST, AUSTIN, TX, 78701', coordinates: { x: -97.7, y: 30.2 }, addressComponents: { city: 'AUSTIN', state: 'TX', zip: '78701' } }] } };
const osm = [{ lat: '37.44', lon: '-122.15', display_name: 'Palo Alto, Santa Clara County, California, USA', address: { city: 'Palo Alto', 'ISO3166-2-lvl4': 'US-CA', postcode: '94301' } }];

describe('OpenGeocoder', () => {
  it('uses the Census for street addresses, and caches', async () => {
    const f = mock(census);
    const g = new OpenGeocoder(store, f);
    expect(await g.locate('1 Main St, Austin')).toEqual({ lat: 30.2, lng: -97.7, matched: '1 MAIN ST, AUSTIN, TX, 78701', city: 'AUSTIN', state: 'TX', zip: '78701', precision: 'address' });
    await g.locate('1 main st, austin ');
    expect(f.spy).toHaveBeenCalledTimes(1);
  });
  it('uses OpenStreetMap for cities', async () => {
    const f = mock(osm);
    expect(await new OpenGeocoder(store, f).locate('Palo Alto')).toMatchObject({ matched: 'Palo Alto, Santa Clara County', state: 'CA', zip: '94301', precision: 'area' });
    expect(f.spy.mock.calls[0]![0]).toContain('nominatim');
  });
  it('falls back when the Census has no match', async () => {
    const f = mock({ result: { addressMatches: [] } }, osm);
    expect(await new OpenGeocoder(store, f).locate('1 Infinite Loop')).toMatchObject({ city: 'Palo Alto' });
  });
  it('does not remember "not found" from an outage', async () => {
    let down = true;
    const f = (async (u: string) => (u.includes('census') ? (down ? json({}, 503) : json(census)) : json([]))) as unknown as typeof fetch;
    const g = new OpenGeocoder(store, f);
    await expect(g.locate('1 Main St')).rejects.toThrow('unavailable');
    down = false;
    expect(await g.locate('1 Main St')).toMatchObject({ city: 'AUSTIN' });
  });
  it('knows a house from a city', async () => {
    const house = [{ ...osm[0], address: { ...osm[0]!.address, house_number: '5' } }];
    expect((await new OpenGeocoder(store, mock({ result: { addressMatches: [] } }, house)).locate('5 X St'))!.precision).toBe('address');
  });
  it('returns null when nothing matches, and copes with sparse results', async () => {
    expect(await new OpenGeocoder(store, mock([])).locate('zzz')).toBeNull();
    expect(await new OpenGeocoder(store, mock([{ lat: '1', lon: '2', display_name: 'X' }])).locate('x')).toMatchObject({ city: '', state: '', zip: '' });
  });
});

describe('OverpassPlaces', () => {
  const box = { south: 37.31, west: -121.93, north: 37.34, east: -121.88 };
  it('reads points and areas, and skips entries without a position', async () => {
    const f = mock({ elements: [{ lat: 1, lon: 2, tags: { name: 'Shop' } }, { center: { lat: 3, lon: 4 } }, {}] });
    const p = new OverpassPlaces(store, f);
    expect(await p.find('transit_stop', box)).toEqual([{ lat: 1, lng: 2, name: 'Shop' }, { lat: 3, lng: 4, name: 'an unnamed transit stop' }]);
    await p.find('transit_stop', { ...box, south: 37.312 });
    expect(f.spy).toHaveBeenCalledTimes(1);
  });
  it('only ever widens the box', async () => {
    const f = mock({ elements: [] });
    await new OverpassPlaces(store, f).find('park', box);
    const body = decodeURIComponent(String(f.spy.mock.calls[0]![1]!.body)).replace(/\+/g, ' ');
    expect(body).toContain('(37.30,-121.95,37.35,-121.85)');
  });
  it('does not mistake a timeout for an empty area', async () => {
    const f = mock({ elements: [], remark: 'runtime error: Query timed out' });
    await expect(new OverpassPlaces(store, f).find('park', box)).rejects.toThrow('timed out');
  });
  const answer = (reply: (host: string) => Response) => {
    const hosts: string[] = [];
    const f = (async (u: string) => { const { host } = new URL(u); hosts.push(host); return reply(host); }) as unknown as typeof fetch;
    return { f, hosts };
  };
  it('asks the next server when one refuses, and never the community-only one', async () => {
    const { f, hosts } = answer((host) => { if (host.startsWith('ovp')) throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }); return json({ elements: [{ lat: 1, lon: 2 }] }); });
    expect(await new OverpassPlaces(store, f).find('gym', box)).toHaveLength(1);
    expect(hosts).toEqual(['ovp.dresel.systems', 'overpass.private.coffee']);
  });
  it('asks the next server when one answers without a list', async () => {
    const { f, hosts } = answer((host) => (host.startsWith('ovp') ? json({ error: 'busy' }) : json({ elements: [] })));
    expect(await new OverpassPlaces(store, f).find('gym', { ...box, south: 35 })).toEqual([]);
    expect(hosts).toHaveLength(2);
  });
  it('tries a server that just failed last, so a hanging one is not waited for each time', async () => {
    const { f, hosts } = answer((host) => (host.startsWith('ovp') ? json({}, 504) : json({ elements: [] })));
    const p = new OverpassPlaces(store, f);
    await p.find('gym', { ...box, south: 34 });
    await p.find('cafe', { ...box, south: 34 });
    expect(hosts).toEqual(['ovp.dresel.systems', 'overpass.private.coffee', 'overpass.private.coffee']);
  });
  it('says what every server answered when all fail', async () => {
    const { f } = answer((host) => { if (host.startsWith('ovp')) throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }); return json({}, 502); });
    await expect(new OverpassPlaces(store, f).find('gym', { ...box, south: 36 })).rejects.toThrow('ovp.dresel.systems: fetch failed (ECONNREFUSED); overpass.private.coffee: overpass.private.coffee returned 502');
  });
  it('skips the North America server for Hawaii, where it would wrongly find nothing', async () => {
    const { f, hosts } = answer(() => json({ elements: [] }));
    await new OverpassPlaces(store, f).find('gym', { south: 21.2, west: -157.9, north: 21.4, east: -157.7 });
    expect(hosts).toEqual(['overpass.private.coffee']);
  });
  it('keeps to four queries at once', async () => {
    let running = 0;
    let most = 0;
    const f = (async () => { most = Math.max(most, ++running); await new Promise((r) => setTimeout(r, 5)); running--; return json({ elements: [] }); }) as unknown as typeof fetch;
    const p = new OverpassPlaces(store, f);
    await Promise.all(Array.from({ length: 9 }, (_, i) => p.find('cafe', { ...box, south: 30 + i / 10, north: 31 + i / 10 })));
    expect(most).toBe(4);
  });
  it('fails loudly on an error status', async () => {
    await expect(new OverpassPlaces(store, (async () => json({}, 504))).find('park', box)).rejects.toThrow('504');
  });
});

describe('OsrmRouting', () => {
  const to = { lat: 37, lng: -122 };
  it('converts seconds to minutes, keeps missing routes, and caches', async () => {
    const f = mock({ durations: [[600], [null]] });
    const from = [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }];
    const r = new OsrmRouting(store, f);
    expect(await r.driveMinutes(from, to)).toEqual([10, null]);
    expect(await r.driveMinutes([...from].reverse(), to)).toEqual([null, 10]);
    expect(f.spy).toHaveBeenCalledTimes(1);
    expect(f.spy.mock.calls[0]![0]).toContain('sources=0;1&destinations=2');
  });
  it('splits large searches and keeps every answer with its home', async () => {
    const sizes: number[] = [];
    const f = (async (u: string) => {
      const points = new URL(u).pathname.split('/').at(-1)!.split(';').slice(0, -1);
      sizes.push(points.length);
      return json({ durations: points.map((p) => [Number(p.split(',')[1]) * 60]) });
    }) as unknown as typeof fetch;
    const homes = Array.from({ length: 200 }, (_, i) => ({ lat: i / 10, lng: 5 }));
    const minutes = await new OsrmRouting(store, f, 0).driveMinutes(homes, to);
    expect(sizes).toEqual([90, 90, 20]);
    minutes.forEach((m, i) => expect(m).toBeCloseTo(i / 10));
  });
  it('asks the second server the same question when the first is down or answers oddly', async () => {
    for (const [lat, first] of [[5, () => json({}, 502)], [6, () => json({ code: 'InvalidQuery' })]] as const) {
      const asked: string[] = [];
      const f = (async (u: string) => { asked.push(u); return u.includes('project-osrm') ? first() : json({ durations: [[600]] }); }) as unknown as typeof fetch;
      expect(await new OsrmRouting(store, f, 0).driveMinutes([{ lat, lng: 5 }], to)).toEqual([10]);
      expect(asked.map((u) => u.split('/table')[0])).toEqual(['https://router.project-osrm.org', 'https://routing.openstreetmap.de/routed-car']);
      expect(asked[0]!.split('/table')[1]).toBe(asked[1]!.split('/table')[1]);
    }
  });
});

it.each([['AE', 'T', 'high'], ['X', 'F', 'not_high'], ['D', 'F', 'undetermined'], ['OPEN WATER', 'F', 'undetermined']])('zone %s is %s, %s', (zone, sfha, risk) => {
  expect(floodRisk(zone, sfha)).toBe(risk);
});

describe('FemaFlood', () => {
  const p = { lat: 37, lng: -122 };
  it('reads a zone and caches it', async () => {
    const f = mock({ features: [{ attributes: { FLD_ZONE: 'AE', SFHA_TF: 'T' } }] });
    const flood = new FemaFlood(store, f);
    expect(await flood.zone(p)).toEqual({ zone: 'AE', risk: 'high' });
    await flood.zone(p);
    expect(f.spy).toHaveBeenCalledTimes(1);
  });
  it('separates "not mapped" from "failed"', async () => {
    expect(await new FemaFlood(store, mock({ features: [] })).zone(p)).toBeNull();
    await expect(new FemaFlood(store, mock({ error: { code: 500 } })).zone({ lat: 1, lng: 1 })).rejects.toThrow('fema');
  });
});

describe('CalFireZones', () => {
  const p = { lat: 37, lng: -122, state: 'CA' };
  const maps = (local: object, state: object) => {
    const spy = vi.fn(async (url: string) => Response.json(url.includes('LRA25') ? local : state));
    return Object.assign(spy as unknown as typeof fetch, { spy });
  };
  const zones = (...names: string[]) => ({ features: names.map((FHSZ_Description) => ({ attributes: { FHSZ_Description } })) });
  it('takes the worst zone from the city and state maps, and caches it', async () => {
    const f = maps(zones('Moderate'), zones('Very High'));
    const fire = new CalFireZones(store, f);
    expect(await fire.zone(p)).toBe('Very High');
    await fire.zone(p);
    expect(f.spy).toHaveBeenCalledTimes(2);
  });
  it('tells rated and safe apart from never rated', async () => {
    // Answers seen on the live maps: downtown San Jose, then Yosemite Valley.
    expect(await new CalFireZones(store, maps(zones('NonWildland'), zones())).zone(p)).toBe('none');
    expect(await new CalFireZones(store, maps(zones(), zones())).zone({ ...p, lat: 3 })).toBe('unmapped');
    expect(await new CalFireZones(store, maps(zones('NonWildland'), zones('High'))).zone({ ...p, lat: 4 })).toBe('High');
  });
  it('fails, rather than guess, when a map errors or uses a new name', async () => {
    await expect(new CalFireZones(store, maps(zones(), { error: {} })).zone({ ...p, lat: 1 })).rejects.toThrow('error');
    await expect(new CalFireZones(store, maps(zones('Extreme'), zones())).zone({ ...p, lat: 2 })).rejects.toThrow('Unfamiliar');
  });
  it('does not call out for homes outside California', async () => {
    const f = maps(zones(), zones());
    expect(await new CalFireZones(store, f).zone({ ...p, state: 'TX' })).toBeNull();
    expect(f.spy).not.toHaveBeenCalled();
  });
});
