import { serve } from '@hono/node-server';
import { createMcpHandler, isLegacyRequest, WebStandardStreamableHTTPServerTransport, type McpServer } from '@modelcontextprotocol/server';
import type { AddressInfo } from 'node:net';
import { callerOf, type RateLimit } from './limits.js';

/** Builds a server for one request. The caller is null when the host doesn't say who it is. */
type MakeServer = (caller: string | null) => McpServer;

const MAX_BODY_BYTES = 100_000;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': '*',
};

/**
 * Every tool answers once, so nothing needs streaming. Plain JSON also gets through
 * proxies and tunnels that don't support Server-Sent Events. The SDK always streams to
 * clients on 2025 protocol versions, so those are served by our own stateless transport.
 */
async function answerLegacy(server: McpServer, request: Request): Promise<Response> {
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}

/** Reads the body, but stops as soon as it is too large. Returns null in that case. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** A web-standard handler. Any origin may call it: it is read-only, public and has no sign-in. */
export function createFetchHandler(makeServer: MakeServer, previewHtml?: string, requests?: RateLimit) {
  const mcp = createMcpHandler(({ requestInfo }) => makeServer(callerOf(requestInfo)), { responseMode: 'json' });
  const respond = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
    if (pathname === '/healthz') return Response.json({ ok: true });
    if (pathname === '/' && previewHtml) return new Response(previewHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (pathname !== '/mcp') return new Response('Not found. The MCP endpoint is /mcp.', { status: 404 });
    const wait = requests?.take(callerOf(request)) ?? 0;
    if (wait > 0) return new Response('Too many requests', { status: 429, headers: { 'Retry-After': String(wait) } });
    if (request.method !== 'POST') return mcp.fetch(request);
    const body = await readBody(request);
    if (body === null) return new Response('Request too large', { status: 413 });
    const copy = () => new Request(request.url, { method: 'POST', headers: request.headers, body });
    return (await isLegacyRequest(copy())) ? answerLegacy(makeServer(callerOf(request)), copy()) : mcp.fetch(copy());
  };
  return async (request: Request): Promise<Response> => {
    const response = await respond(request);
    const headers = new Headers(response.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(response.body, { status: response.status, headers });
  };
}

export function startHttp(
  makeServer: MakeServer,
  port: number,
  previewHtml?: string,
  requests?: RateLimit,
): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: createFetchHandler(makeServer, previewHtml, requests), port }, (info: AddressInfo) =>
      resolve({
        port: info.port,
        close: () => new Promise<void>((done) => server.close(() => done())),
      }),
    );
    server.once('error', reject);
  });
}
