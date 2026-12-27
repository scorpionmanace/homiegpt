import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NoListings } from '../../src/providers/listings.js';
import { createService, readNumber } from '../../src/server/config.js';
import { startHttp } from '../../src/server/http.js';
import { createServer, UI_URI } from '../../src/server/mcp.js';
import type { HomeService } from '../../src/server/service.js';

type Result = { content: { type: string; text: string }[]; structuredContent?: Record<string, any>; isError?: boolean };
let dir: string;
let http: Awaited<ReturnType<typeof startHttp>>;
let url: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hg-'));
  const { service } = createService({ HOMIEGPT_DATA_DIR: dir, HOMIEGPT_SAMPLE: '1' });
  http = await startHttp(() => createServer(service, '<!doctype html><title>cards</title>'), 0, '<h1>preview</h1>');
  url = `http://localhost:${http.port}`;
});
afterAll(() => http.close());

const connectors = {
  http: async () => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));
    return client;
  },
  stdio: async () => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', 'src/server/cli.ts'], env: { ...process.env, HOMIEGPT_DATA_DIR: dir, HOMIEGPT_SAMPLE: '1' }, stderr: 'ignore' }),
    );
    return client;
  },
};

const criteria = [
  { label: 'Under $1.6M', kind: 'listing_field', field: 'price', max: 1_600_000, importance: 'must' },
  { label: '40 minutes to Palo Alto', kind: 'commute', to_address: 'Palo Alto, CA', max_minutes: 40, importance: 'must' },
  { label: '20 miles from Palo Alto', kind: 'distance', to_address: 'Palo Alto, CA', max_miles: 20, importance: 'nice' },
  { label: 'Near groceries', kind: 'near_place', category: 'supermarket', max_miles: 1, importance: 'nice' },
  { label: 'No flood risk', kind: 'flood_zone', importance: 'nice' },
  { label: 'Natural light', kind: 'unverifiable', importance: 'nice' },
];

describe.each(Object.entries(connectors))('over %s', (_name, connect) => {
  let client: Client;
  beforeAll(async () => { client = await connect(); }, 20_000);
  afterAll(() => client.close());
  const call = async (name: string, args: object) => (await client.callTool({ name, arguments: args as Record<string, unknown> })) as unknown as Result;

  it('offers five read-only tools, and UI only on the three that display', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['check_homes', 'compare_homes', 'get_home_details', 'search_homes', 'show_homes']);
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(true);
    const withUi = tools.filter((t) => (t._meta as any)?.ui?.resourceUri === UI_URI).map((t) => t.name);
    expect(withUi.sort()).toEqual(['check_homes', 'compare_homes', 'show_homes']);
  });
  it('keeps the schemas flat, for assistants that struggle with unions', async () => {
    const { tools } = await client.listTools();
    for (const t of tools) expect(JSON.stringify(t.inputSchema)).not.toMatch(/anyOf|oneOf|allOf/);
  });
  it('serves the cards as an MCP App', async () => {
    const { contents } = await client.readResource({ uri: UI_URI });
    expect(contents[0]!.mimeType).toBe('text/html;profile=mcp-app');
  });
  it('goes from search to cards to comparison to details', async () => {
    const search = await call('search_homes', { city: 'San Jose', state: 'CA', listing_type: 'sale', criteria });
    expect(search.isError).toBeFalsy();
    const { search_id, homes } = search.structuredContent!;
    expect(homes.length).toBeGreaterThanOrEqual(3);
    for (const { checks } of homes) {
      expect(checks).toHaveLength(criteria.length);
      expect(checks.every((c: any) => c.importance === 'nice' || c.status !== 'missed')).toBe(true);
    }
    // The text alone must carry the answer, for assistants without UI.
    for (const e of homes) expect(search.content[0]!.text).toContain(e.home.address);
    expect(search.content[0]!.text).toContain('SAMPLE DATA');

    const ids = homes.slice(0, 3).map((e: any) => e.home.id);
    expect((await call('show_homes', { search_id })).structuredContent).toMatchObject({ view: 'results' });
    expect((await call('show_homes', { search_id, home_ids: [ids[1]] })).structuredContent!.homes).toHaveLength(1);
    const compared = await call('compare_homes', { search_id, home_ids: ids });
    expect(compared.structuredContent).toMatchObject({ view: 'comparison' });
    expect(compared.content[0]!.text).toContain('- #3:');
    const details = await call('get_home_details', { search_id, home_id: ids[0] });
    expect(details.content[0]!.text).toContain('Natural light');
    const checked = await call('check_homes', { homes: [{ address: homes[0].home.address, price: homes[0].home.price }], criteria });
    expect(checked.structuredContent).toMatchObject({ availability_confirmed: false, sample: true });
  });
  it('returns advice, not a crash, for bad requests', async () => {
    expect(await call('show_homes', { search_id: 'nope' })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('expired') }] });
    expect((await call('search_homes', { city: 'Boise', state: 'ID', listing_type: 'sale', criteria: [] })).content[0]!.text).toContain('San Jose');
    for (const address of ['1 Real Street, Boise, ID', '99999 Nowhere Blvd, San Jose, CA']) {
      expect(await call('check_homes', { homes: [{ address }], criteria })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Couldn't find") }] });
    }
    const badLink = await call('check_homes', { homes: [{ address: '1 A St, X, CA', url: 'javascript:alert(1)' }], criteria });
    expect(badLink.isError).toBe(true);
    const invalid = await call('search_homes', { zip: '95100', listing_type: 'sale', criteria: [{ label: 'x', kind: 'commute', importance: 'must' }] });
    expect(invalid.isError).toBe(true);
    expect(invalid.content[0]!.text).toContain('needs to_address');
  });
});

describe('http routes', () => {
  it('answers health checks and unknown paths', async () => {
    expect(await (await fetch(`${url}/healthz`)).json()).toEqual({ ok: true });
    expect((await fetch(`${url}/other`)).status).toBe(404);
  });
  it('serves the preview page only when given one', async () => {
    expect(await (await fetch(url)).text()).toContain('preview');
    const plain = await startHttp(() => createServer({} as HomeService, ''), 0);
    expect((await fetch(`http://localhost:${plain.port}/`)).status).toBe(404);
    await plain.close();
  });
  it('allows browser clients', async () => {
    const r = await fetch(`${url}/mcp`, { method: 'OPTIONS' });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
  });
  it.each(['2025-06-18', '2025-11-25'])('answers %s clients with plain JSON, not a stream', async (protocolVersion) => {
    const post = (body: object) =>
      fetch(`${url}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': protocolVersion },
        body: JSON.stringify({ jsonrpc: '2.0', ...body }),
      });
    const init = await post({ id: 1, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    expect(init.headers.get('content-type')).toContain('application/json');
    expect(((await init.json())).result.protocolVersion).toBe(protocolVersion);
    expect((await post({ method: 'notifications/initialized' })).status).toBe(202);
    const list = await post({ id: 2, method: 'tools/list' });
    expect(list.headers.get('content-type')).toContain('application/json');
    expect(((await list.json())).result.tools).toHaveLength(5);
  });
  it('stops reading an endless upload', async () => {
    let sent = 0;
    const body = new ReadableStream({ pull: (c) => { sent += 50_000; if (sent > 50_000_000) c.close(); else c.enqueue(new Uint8Array(50_000)); } });
    const status = await fetch(`${url}/mcp`, { method: 'POST', body, duplex: 'half' } as RequestInit).then((r) => r.status, () => 'closed');
    expect([413, 'closed']).toContain(status);
    expect(sent).toBeLessThan(20_000_000);
  });
  it('reports a port that is taken', async () => {
    await expect(startHttp(() => createServer({} as HomeService, ''), http.port)).rejects.toThrow('EADDRINUSE');
  });
  it('refuses oversized requests and plain GETs', async () => {
    expect((await fetch(`${url}/mcp`, { method: 'POST', body: 'x'.repeat(100_001) })).status).toBe(413);
    expect((await fetch(`${url}/mcp`)).status).toBe(405);
  });
});

it('hides unexpected errors from the assistant', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const broken = { search: async () => { throw new Error('secret path /etc'); } } as unknown as HomeService;
  const s = await startHttp(() => createServer(broken, ''), 0);
  const client = new Client({ name: 't', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${s.port}/mcp`)));
  const r = await client.callTool({ name: 'search_homes', arguments: { zip: '95100', listing_type: 'sale', criteria: [] } });
  expect(r.isError).toBe(true);
  expect(JSON.stringify(r)).not.toContain('secret');
  expect(log).toHaveBeenCalled();
  await client.close();
  await s.close();
  log.mockRestore();
});

describe('config', () => {
  it('uses invented homes only when asked to', () => {
    expect(createService({ HOMIEGPT_SAMPLE: '1' }).mode).toBe('sample');
    expect(createService({}).mode).toBe('check-only');
    expect(createService({ RENTCAST_API_KEY: 'k', HOMIEGPT_DATA_DIR: dir }).mode).toBe('full');
  });
  it('without listings, offers no search and tells the assistant to find homes itself', async () => {
    const { service } = createService({ HOMIEGPT_DATA_DIR: dir });
    const s = await startHttp(() => createServer(service, '', false), 0);
    const client = new Client({ name: 't', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${s.port}/mcp`)));
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(['check_homes', 'compare_homes', 'get_home_details']);
    expect(client.getInstructions()).toContain('search the web');
    await expect(service.search({ zip: '95123', listing_type: 'sale', criteria: [] })).rejects.toThrow('no listing source');
    expect(await new NoListings().record()).toBeNull();
    await client.close();
    await s.close();
  });
  it('rejects bad numbers', () => {
    expect(readNumber({}, 'PORT', 1)).toBe(1);
    expect(readNumber({ PORT: '80' }, 'PORT', 1)).toBe(80);
    expect(() => readNumber({ PORT: 'abc' }, 'PORT', 1)).toThrow('PORT');
  });
});
