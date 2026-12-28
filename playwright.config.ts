import { defineConfig, devices } from '@playwright/test';

const PORT = 8899;
const DEMO_PORT = 8898;
/** `TRUST_PROXY` lets every test come from a network of its own. See `test` in e2e/play.ts. */
const shared = { RESTOCK: 'off', ADMIN_TOKEN: 'e2e', TRUST_PROXY: '1' };

/**
 * Test a fresh game, a predictable hosted round and a demo with simulated players.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  timeout: 30_000,
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: 'npm run -s build && node --disable-warning=ExperimentalWarning e2e/hosted.ts',
      url: `http://localhost:${PORT}/healthz`,
      env: { ...shared, PORT: String(PORT), DATABASE_PATH: ':memory:' },
    },
    {
      command: 'npm run -s start',
      url: 'http://localhost:8897/healthz',
      env: { ...shared, PORT: '8897', DATABASE_PATH: ':memory:' },
    },
    {
      command: 'npm run -s demo -- --players=30 --days=6',
      url: `http://localhost:${DEMO_PORT}/healthz`,
      env: { ...shared, PORT: String(DEMO_PORT) },
    },
  ],
});
