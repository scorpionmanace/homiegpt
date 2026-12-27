import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startHttp } from '../../src/server/http.js';
import { RateLimit } from '../../src/server/limits.js';
import { createServer } from '../../src/server/mcp.js';
import type { HomeService } from '../../src/server/service.js';

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

it('limits each caller, and everyone together', () => {
  let now = 1_000;
  const limit = new RateLimit('test', 2, 3, () => now);
  expect([limit.take('a'), limit.take('a'), limit.take('a')]).toEqual([0, 0, 60]);
  // The refusal cost nothing, so one place is left for someone else.
  now += 20_500;
  expect([limit.take('b'), limit.take('b'), limit.take(null)]).toEqual([0, 40, 40]);
  now += 60_000;
  expect([limit.take('a'), limit.take(null), limit.take(null), limit.take(null)]).toEqual([0, 0, 0, 60]);
});

it('logs a flood once a minute, not once a refusal', () => {
  let now = 0;
  const limit = new RateLimit('test', 1, 5, () => now);
  for (let i = 0; i < 50; i++) limit.take('a');
  expect(console.error).toHaveBeenCalledTimes(1);
  now += 60_000;
  for (let i = 0; i < 50; i++) limit.take('a');
  expect(console.error).toHaveBeenCalledTimes(2);
});

const check = { name: 'check_homes', arguments: { homes: [{ address: '1 Main St, X, CA' }], criteria: [] } };
async function connect(port: number, ip: string, versionNegotiation?: { mode: 'auto' }) {
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp`), { requestInit: { headers: { 'cf-connecting-ip': ip, 'x-forwarded-for': String(Math.random()) } } }));
  return client;
}

it.each([undefined, { mode: 'auto' } as const])('tells the assistant to wait, per caller, and leaves cheap tools alone (%j)', async (version) => {
  const done = async () => ({ text: 'done', data: {} });
  const service = { check: vi.fn(done), details: vi.fn(done) };
  const checks = new RateLimit('checks', 1, 10);
  const server = await startHttp((caller) => createServer(service as unknown as HomeService, '', false, () => checks.take(caller)), 0);
  const [a, b] = [await connect(server.port, '1.1.1.1', version), await connect(server.port, '2.2.2.2', version)];
  expect((await a.callTool(check)).isError).toBeFalsy();
  const refused = await a.callTool(check);
  expect(refused).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/try again in \d+ seconds/) }] });
  expect((await b.callTool(check)).isError).toBeFalsy();
  expect(service.check).toHaveBeenCalledTimes(2);
  expect((await a.callTool({ name: 'get_home_details', arguments: { search_id: 's', home_id: 'h' } })).isError).toBeFalsy();
  await Promise.all([a.close(), b.close()]);
  await server.close();
});

it('counts every check in a batch sent as one request', async () => {
  const service = { check: vi.fn(async () => ({ text: 'done', data: {} })) };
  const checks = new RateLimit('checks', 3, 3);
  const server = await startHttp((caller) => createServer(service as unknown as HomeService, '', false, () => checks.take(caller)), 0);
  const batch = Array.from({ length: 50 }, (_, id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: check }));
  await fetch(`http://localhost:${server.port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(batch) });
  expect(service.check).toHaveBeenCalledTimes(3);
  await server.close();
});

it('answers 429 to a flood, but never to the health check', async () => {
  const server = await startHttp(() => createServer({} as HomeService, ''), 0, undefined, new RateLimit('requests', 1, 1));
  const post = () => fetch(`http://localhost:${server.port}/mcp`, { method: 'POST', body: '{}' });
  expect((await post()).status).not.toBe(429);
  const refused = await post();
  expect(refused.status).toBe(429);
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
  expect((await fetch(`http://localhost:${server.port}/healthz`)).status).toBe(200);
  await server.close();
});
