import { defineConfig, devices } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8799;
export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Set CHROMIUM_PATH to use an installed browser instead of Playwright's own.
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // A plain narrow viewport: device emulation mis-scales sandboxed frames in some Chromium builds.
    { name: 'phone', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, colorScheme: 'dark' } },
  ],
  webServer: {
    // The built server, exactly as it ships.
    command: 'node dist/server/cli.js --http',
    url: `http://localhost:${PORT}/healthz`,
    env: { PORT: String(PORT), HOMIEGPT_SAMPLE: '1', HOMIEGPT_DATA_DIR: mkdtempSync(join(tmpdir(), 'homiegpt-e2e-')) },
  },
});
