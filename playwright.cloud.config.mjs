import { defineConfig, devices } from '@playwright/test';
import { readCloudEnvironment } from './e2e/cloud/environment.mjs';

const { url, key } = readCloudEnvironment(process.env);
const baseURL = 'http://127.0.0.1:4180';

export default defineConfig({
  testDir: './e2e/cloud',
  testMatch: '**/*.cloud.js',
  forbidOnly: true,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  outputDir: 'test-results/cloud',
  reporter: [['list']],
  use: { actionTimeout: 15_000, navigationTimeout: 20_000, baseURL, serviceWorkers: 'block', trace: 'off', screenshot: 'off' },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], locale: 'de-DE' } },
    { name: 'chromium-mobile', use: { ...devices['Pixel 7'], locale: 'de-DE' } }
  ],
  webServer: {
    command: 'npm run build -- --outDir dist-e2e-cloud && npm run preview -- --host 127.0.0.1 --port 4180 --strictPort --outDir dist-e2e-cloud',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: key, VITE_OUTBOX_ENABLED: 'false' }
  }
});
