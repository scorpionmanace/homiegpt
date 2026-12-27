#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { readFile } from 'node:fs/promises';
import { createService, readNumber } from './config.js';
import { startHttp } from './http.js';
import { RateLimit } from './limits.js';
import { createServer } from './mcp.js';

const http = process.argv.includes('--http');
if (process.argv.includes('--help')) {
  console.log('homiegpt          Run as a local MCP server over stdio\nhomiegpt --http   Run as a web server at /mcp');
  process.exit(0);
}

const { service, mode } = createService(process.env);
const html = await readFile(new URL('../ui/index.html', import.meta.url), 'utf8').catch(
  () => '<!doctype html><p>The cards have not been built. Run npm run build.</p>',
);

// stdout belongs to the protocol in stdio mode, so all logging goes to stderr.
if (http) {
  // Sample mode is offline, so there is nothing to protect.
  const perMinute = mode === 'sample' ? 0 : readNumber(process.env, 'HOMIEGPT_CHECKS_PER_MINUTE', 30);
  // One caller gets at most a third, so nobody can use it all up. Assistants share addresses, so don't go much lower.
  const checks = perMinute > 0 ? new RateLimit('home checks', Math.ceil(perMinute / 3), perMinute) : null;
  // A single check takes several small requests, so this only stops floods.
  const requests = checks ? new RateLimit('requests', 120, 600) : undefined;
  const makeServer = (caller: string | null) => createServer(service, html, mode !== 'check-only', () => checks?.take(caller) ?? 0);
  // The preview page only offers sample searches, so live servers don't show it.
  const preview = mode === 'sample' ? await readFile(new URL('../demo/index.html', import.meta.url), 'utf8').catch(() => undefined) : undefined;
  const { port, close } = await startHttp(makeServer, readNumber(process.env, 'PORT', 8787), preview, requests).catch((error: Error) => {
    console.error(`Couldn't start: ${error.message}`);
    process.exit(1);
  });
  // Containers stop with SIGTERM, which Node ignores when it is the first process.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void close().then(() => process.exit(0)));
  console.error(`homiegpt (${mode} mode) is listening on http://localhost:${port}/mcp`);
} else {
  serveStdio(() => createServer(service, html, mode !== 'check-only'));
  console.error(`homiegpt (${mode} mode) is ready on stdio`);
}
