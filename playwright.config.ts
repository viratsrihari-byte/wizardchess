import { defineConfig, devices } from '@playwright/test';

// Set PW_CHANNEL=chrome to use an installed Google Chrome instead of `npx playwright install chromium`.
const channel = process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {};

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5199', ...channel },
  webServer: { command: 'npx vite --port 5199 --strictPort', url: 'http://localhost:5199', reuseExistingServer: true },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...channel, viewport: { width: 1440, height: 900 } } },
    { name: 'phone-360', use: { ...devices['Galaxy S9+'], ...channel, viewport: { width: 360, height: 740 } } },
  ],
});
