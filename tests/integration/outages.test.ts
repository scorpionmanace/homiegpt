import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NoListings } from '../../src/providers/listings.js';
import { sampleServices } from '../../src/providers/sample.js';
import { FileStore } from '../../src/providers/store.js';
import { withDeadline } from '../../src/server/deadline.js';
import { checkInput, HomeService } from '../../src/server/service.js';
import type { Services } from '../../src/core/types.js';

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => void (log = vi.spyOn(console, 'error').mockImplementation(() => undefined)));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const folder = () => mkdtemp(join(tmpdir(), 'hg-'));
const input = checkInput.parse({
  homes: [{ address: '303 Sample St, San Jose, CA', price: 900_000 }],
  criteria: [
    { label: 'Drive', kind: 'commute', to_address: 'Palo Alto, CA', max_minutes: 60, importance: 'must' },
    { label: 'No flood risk', kind: 'flood_zone', importance: 'nice' },
  ],
});
const statuses = (r: { data: Record<string, unknown> }) => (r.data.homes as { checks: { status: string }[] }[])[0]!.checks.map((c) => c.status);

it('answers with everything else when one service never does', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const services: Services = { ...sampleServices(), flood: { source: 'FEMA', zone: () => new Promise(() => undefined) } };
  const service = new HomeService(new NoListings(), services, new FileStore(await folder()));
  let done = false;
  const result = service.check(input).finally(() => (done = true));
  while (!done) { await vi.advanceTimersByTimeAsync(1_000); await new Promise((r) => setImmediate(r)); }
  expect(statuses(await result)).toEqual(['met', 'unknown']);
  expect(log.mock.calls.flat()).toContain('Data source failed: FEMA: took too long');
});

it('does not start a lookup after the deadline', async () => {
  const real = sampleServices();
  const zone = vi.spyOn(real.fire, 'zone');
  const late = withDeadline(real, 0);
  await expect(late.fire.zone({ lat: 1, lng: 1, state: 'CA' })).rejects.toThrow('took too long');
  await expect(late.places.find('park', { south: 0, north: 1, west: 0, east: 1 })).rejects.toThrow('took too long');
  expect(zone).not.toHaveBeenCalled();
});

it('still answers when nothing can be saved', async () => {
  const store = new FileStore(await folder());
  vi.spyOn(store, 'set').mockRejectedValue(new Error('ENOSPC: disk full'));
  const service = new HomeService(new NoListings(), sampleServices(), store);
  expect(statuses(await service.check(input))).toEqual(['met', expect.any(String)]);
  expect(await store.remember('k', 1_000, async () => 'answer')).toBe('answer');
  expect(log.mock.calls.flat()).toContain('Could not save the search:');
});

it('logs how long a check took, without any address', async () => {
  await new HomeService(new NoListings(), sampleServices(), new FileStore(await folder())).check(input);
  expect(log.mock.calls.flat().join(' ')).toMatch(/^Checked 1 homes against 2 needs in \d+ ms$/);
});

it('shares one load between callers, remembers null, and forgets failures', async () => {
  const store = new FileStore(await folder());
  const load = vi.fn(async () => { await new Promise((r) => setTimeout(r, 5)); return null; });
  expect(await Promise.all([store.remember('a', 1_000, load), store.remember('a', 1_000, load)])).toEqual([null, null]);
  expect(await store.remember('a', 1_000, load)).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
  await expect(store.remember('b', 1_000, async () => { throw new Error('down'); })).rejects.toThrow('down');
  expect(await store.remember('b', 1_000, async () => 'up')).toBe('up');
});
