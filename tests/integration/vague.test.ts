import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { sampleServices } from '../../src/providers/sample.js';
import { NoListings } from '../../src/providers/listings.js';
import { FileStore } from '../../src/providers/store.js';
import { checkInput, HomeService } from '../../src/server/service.js';

const make = async () => new HomeService(new NoListings(), sampleServices(), new FileStore(await mkdtemp(join(tmpdir(), 'hg-'))));
const homes = [{ address: '303 Sample St, San Jose, CA', price: 900_000 }, { address: '114 Demo Ct, San Jose, CA', price: 1_100_000 }];
const quiet = { label: 'Quiet', kind: 'unverifiable', importance: 'nice' } as const;

it('does not ask the assistant for a best fit when nothing could be confirmed', async () => {
  const s = await make();
  const vague = await s.check(checkInput.parse({ homes, criteria: [quiet] }));
  expect(vague.text).toContain('Nothing could be confirmed');
  expect(vague.text).not.toMatch(/best fit (and why|first)/);
  const checked = await s.check(checkInput.parse({ homes, criteria: [quiet, { label: 'Under $1M', kind: 'listing_field', field: 'price', max: 1e6, importance: 'must' }] }));
  expect(checked.text).toContain('best fit and why');
});

it('shows homes when the user has not named a need yet', async () => {
  const s = await make();
  const r = await s.check(checkInput.parse({ homes, criteria: [] }));
  expect(r.data).toMatchObject({ view: 'results', total_matches: 2 });
  expect(r.text).toContain('No needs were given');
  const ids = (r.data.homes as { home: { id: string } }[]).map((e) => e.home.id);
  expect((await s.compare({ search_id: r.data.search_id as string, home_ids: ids })).data).toMatchObject({ view: 'comparison' });
});
