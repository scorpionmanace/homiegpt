#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { readFile } from 'node:fs/promises';
import { createService, readNumber } from './config.js';
import { startHttp } from './http.js';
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
const makeServer = () => createServer(service, html, mode !== 'check-only');

// stdout belongs to the protocol in stdio mode, so all logging goes to stderr.
if (http) {
  // The preview page only offers sample searches, so live servers don't show it.
  const preview = mode === 'sample' ? await readFile(new URL('../demo/index.html', import.meta.url), 'utf8').catch(() => undefined) : undefined;
  const { port, close } = await startHttp(makeServer, readNumber(process.env, 'PORT', 8787), preview).catch((error: Error) => {
    console.error(`Couldn't start: ${error.message}`);
    process.exit(1);
  });
  // Containers stop with SIGTERM, which Node ignores when it is the first process.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void close().then(() => process.exit(0)));
  console.error(`homiegpt (${mode} mode) is listening on http://localhost:${port}/mcp`);
} else {
  serveStdio(makeServer);
  console.error(`homiegpt (${mode} mode) is ready on stdio`);
}
