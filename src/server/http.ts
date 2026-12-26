import { serve } from '@hono/node-server';
import { createMcpHandler, type McpServer } from '@modelcontextprotocol/server';
import type { AddressInfo } from 'node:net';

const MAX_BODY_BYTES = 100_000;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': '*',
};

/** A web-standard handler. Any origin may call it: it is read-only, public and has no sign-in. */
export function createFetchHandler(makeServer: () => McpServer, previewHtml?: string) {
  const mcp = createMcpHandler(() => makeServer());
  const respond = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
    if (pathname === '/healthz') return Response.json({ ok: true });
    if (pathname === '/' && previewHtml) return new Response(previewHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (pathname !== '/mcp') return new Response('Not found. The MCP endpoint is /mcp.', { status: 404 });
    if (request.method !== 'POST') return mcp.fetch(request);
    const body = await request.text();
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) return new Response('Request too large', { status: 413 });
    return mcp.fetch(new Request(request.url, { method: 'POST', headers: request.headers, body }));
  };
  return async (request: Request): Promise<Response> => {
    const response = await respond(request);
    const headers = new Headers(response.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(response.body, { status: response.status, headers });
  };
}

export function startHttp(
  makeServer: () => McpServer,
  port: number,
  previewHtml?: string,
): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = serve({ fetch: createFetchHandler(makeServer, previewHtml), port }, (info: AddressInfo) =>
      resolve({
        port: info.port,
        close: () => new Promise<void>((done) => server.close(() => done())),
      }),
    );
  });
}
