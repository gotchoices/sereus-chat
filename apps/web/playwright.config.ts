import { defineConfig, devices } from '@playwright/test';

/** The relay of e2e/relay.mjs, whose address never changes. */
const RELAY = '/ip4/127.0.0.1/tcp/4297/ws/p2p/12D3KooWRawPbxPtP1eZaJpumGnyWX2DcUyd3RQnydr3eAto4Az7';
const PORT = 4296;

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results/output',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}/`, trace: 'retain-on-failure', actionTimeout: 15_000 },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: [
    { command: 'node e2e/relay.mjs 4297', port: 4297 },
    {
      // A build of its own, with the test relay, so that it can't be published by mistake.
      command: `npx vite build && npx vite preview --port ${PORT} --strictPort`,
      env: { VITE_RELAY_ADDR: RELAY, BUILD_DIR: 'test-results/site' },
      port: PORT,
      timeout: 300_000,
      reuseExistingServer: false,
    },
  ],
});
