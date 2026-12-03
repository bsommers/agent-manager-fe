import { defineConfig } from '@playwright/test';
import * as path from 'node:path';

// Mock-mode e2e (Phase 7, D-11..D-13): the offline mock gateway plus a vite dev server pointed at it.
// The ports avoid the user's running stack; a reserved port is refused before anything starts.
const FORBIDDEN_PORTS = [8088, 8089, 3000, 18090, 13000];

function portFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const port = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`${name} must be an integer port in 1024..65535`);
  }
  if (FORBIDDEN_PORTS.includes(port)) {
    throw new Error(`${name} ${port} is reserved for the running stack; pick another port`);
  }
  return port;
}

const mockPort = portFromEnv('MOCK_PORT', 18190);
const vitePort = portFromEnv('MOCK_VITE_PORT', 13100);
if (mockPort === vitePort) throw new Error('MOCK_PORT and MOCK_VITE_PORT must differ');

const repoRoot = path.resolve(__dirname, '..');
const serverDir = path.join(repoRoot, 'server');

export default defineConfig({
  testDir: './e2e/mock',
  testMatch: '**/*.e2e.ts',
  outputDir: './test-results/mock',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/mock' }]],
  use: {
    baseURL: `http://127.0.0.1:${vitePort}`,
    // Local runs use the installed Google Chrome; CI uses the bundled chromium (D-12).
    ...(process.env.CI ? {} : { channel: 'chrome' }),
    viewport: { width: 1440, height: 900 },
    video: 'off',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    actionTimeout: 8_000,
  },
  webServer: [
    {
      command: `npm --prefix ${JSON.stringify(serverDir)} run mock -- --port ${mockPort} --scenario normal --seed 1`,
      url: `http://127.0.0.1:${mockPort}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
    {
      command: `./node_modules/.bin/vite --port ${vitePort} --strictPort --host 127.0.0.1`,
      cwd: repoRoot,
      env: { VITE_BACKEND_URL: `http://127.0.0.1:${mockPort}`, VITE_DEMO_MODE: '0' },
      url: `http://127.0.0.1:${vitePort}`,
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
  ],
});
