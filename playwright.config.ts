import { defineConfig, devices } from '@playwright/test';

const PORT = 8899;

/** Runs the built game against the real server, with an empty database and the starter set. No network needed. */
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
  webServer: {
    command: 'npm run -s build && npm run -s start',
    url: `http://localhost:${PORT}/healthz`,
    env: { PORT: String(PORT), DATABASE_PATH: ':memory:', RESTOCK: 'off', ADMIN_TOKEN: 'e2e' },
  },
});
