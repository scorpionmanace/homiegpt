import { describe, expect, it } from 'vitest';
import { sampleServices, SampleListings } from '../../src/providers/sample.js';

const listings = new SampleListings();
describe('sample data', () => {
  it('is repeatable and labelled on every home', async () => {
    const a = await listings.load({ city: 'san jose', state: 'ca' }, 'sale');
    expect(await listings.load({ zip: '95100' }, 'sale')).toEqual(a);
    expect(a.sample).toBe(true);
    expect(a.homes).toHaveLength(60);
    expect(new Set(a.homes.map((h) => h.id)).size).toBe(60);
    for (const h of a.homes) expect(h.source).toContain('not real');
  });
  it('gives rentals rental prices', async () => {
    const rent = await listings.load({ city: 'Austin', state: 'TX' }, 'rent');
    expect(Math.max(...rent.homes.map((h) => h.price!))).toBeLessThan(10_000);
  });
  it('says what it covers instead of inventing other cities', async () => {
    await expect(listings.load({ city: 'Boise', state: 'ID' }, 'sale')).rejects.toThrow('only covers San Jose');
  });
  it('finds its own homes by address, and no others', async () => {
    const { geocoder } = sampleServices();
    const [h] = (await listings.load({ city: 'Chicago', state: 'IL' }, 'sale')).homes;
    expect(await geocoder.locate(h!.address)).toMatchObject({ lat: h!.lat, precision: 'address' });
    expect(await geocoder.locate('99999 Nowhere Blvd, Chicago, IL')).toBeNull();
    expect(await listings.record()).toBeNull();
  });
  it('has working services', async () => {
    const s = sampleServices();
    const to = (await s.geocoder.locate('downtown Palo Alto'))!;
    expect(to).toMatchObject({ matched: 'Palo Alto, CA' });
    expect(await s.geocoder.locate('Narnia')).toBeNull();
    expect((await s.places.find('park', { south: 0, north: 0, west: 0, east: 0 })).length).toBeGreaterThan(20);
    const { homes } = await listings.load({ city: 'San Jose', state: 'CA' }, 'sale');
    expect((await s.routing.driveMinutes(homes, to)).every((m) => m! > 4 && m! < 90)).toBe(true);
    const zones = await Promise.all(homes.map((h) => s.flood.zone(h)));
    expect(new Set(zones.map((z) => z!.risk)).size).toBe(2);
  });
});

it('has fire zones in California only', async () => {
  const s = sampleServices();
  const { homes } = await new SampleListings().load({ city: 'San Jose', state: 'CA' }, 'sale');
  const zones = new Set(await Promise.all(homes.map((h) => s.fire.zone(h))));
  expect([...zones].sort()).toEqual(['High', 'none']);
  expect(await s.fire.zone({ lat: 30, lng: -97, state: 'TX' })).toBeNull();
});
