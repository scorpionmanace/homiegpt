/**
 * Calls the real data services once each. Run by hand: npm run smoke
 * RentCast is only called when RENTCAST_API_KEY is set, and costs one request.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boxAround } from '../src/core/geo.js';
import { CalFireZones, FemaFlood, OpenGeocoder, OsrmRouting, OverpassPlaces } from '../src/providers/open-data.js';
import { RentCastProvider } from '../src/providers/rentcast.js';
import { FileStore } from '../src/providers/store.js';

const store = new FileStore(await mkdtemp(join(tmpdir(), 'homiegpt-smoke-')));
const sanJose = { lat: 37.3382, lng: -121.8863 };
const steps: [string, () => Promise<unknown>][] = [
  ['Geocoder, street address', () => new OpenGeocoder(store).locate('200 E Santa Clara St, San Jose, CA')],
  ['Geocoder, city', () => new OpenGeocoder(store).locate('Palo Alto, CA')],
  ['Places', async () => (await new OverpassPlaces(store).find('supermarket', boxAround([sanJose], 1))).slice(0, 3)],
  ['Commute minutes', () => new OsrmRouting(store).driveMinutes([sanJose], { lat: 37.4443, lng: -122.1598 })],
  ['Flood zone', () => new FemaFlood(store).zone(sanJose)],
  // One of each, so an empty answer from a broken map can't pass for "no hazard".
  ['Fire zone, downtown San Jose (expect none)', async () => {
    const zone = await new CalFireZones(store).zone({ ...sanJose, state: 'CA' });
    if (zone !== 'none') throw new Error(`expected none, got ${zone}`);
    return zone;
  }],
  ['Fire zone, Paradise (expect Very High)', async () => {
    const zone = await new CalFireZones(store).zone({ lat: 39.7596, lng: -121.6219, state: 'CA' });
    if (zone !== 'Very High') throw new Error(`expected Very High, got ${zone}`);
    return zone;
  }],
];
const apiKey = process.env.RENTCAST_API_KEY;
if (apiKey) {
  steps.push(['RentCast', async () => {
    const area = await new RentCastProvider({ apiKey, store, monthlyLimit: 1 }).load({ zip: '95123' }, 'sale');
    return { loaded: area.homes.length, total: area.total_available, first: area.homes[0] };
  }]);
} else console.log('SKIP  RentCast (set RENTCAST_API_KEY to include it)');

let failed = 0;
for (const [name, run] of steps) {
  try {
    console.log(`OK    ${name}:`, JSON.stringify(await run()));
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}:`, error instanceof Error ? error.message : error);
  }
}
process.exitCode = failed ? 1 : 0;
