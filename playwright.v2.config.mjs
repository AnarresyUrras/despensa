import { defineConfig, devices } from '@playwright/test';
import { readV2Environment } from './e2e/v2/environment.mjs';
import { v2WorkerCount } from './e2e/v2/fixture-session.mjs';

const { url, key, ephemeral } = readV2Environment(process.env);
const baseURL = 'http://127.0.0.1:4197';
const executablePath = process.env.E2E_V2_CHROMIUM_PATH;
const launchOptions = executablePath ? { executablePath } : undefined;
const proxy = process.env.E2E_V2_PROXY
  ? { server: process.env.E2E_V2_PROXY, bypass: '127.0.0.1,localhost' } : undefined;

export default defineConfig({
  testDir: './e2e/v2',
  testMatch: '**/*.spec.js',
  forbidOnly: true,
  workers: v2WorkerCount(process.env),
  retries: 0,
  timeout: 90000,
  outputDir: 'test-results/v2-cloud',
  reporter: [['list'], ['./e2e/v2/complete-reporter.mjs']],
  // Never capture traces or screenshots of credential entry in the cloud suite.
  use: { actionTimeout: 15000, navigationTimeout: 20000, baseURL, timezoneId: 'Europe/Berlin', serviceWorkers: 'block', trace: 'off',
    screenshot: 'off', video: 'off', launchOptions, proxy },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], locale: 'de-DE' } },
    { name: 'chromium-mobile', use: { ...devices['Pixel 7'], locale: 'de-DE' } }
  ],
  webServer: {
    command: 'npm run build -- --outDir dist-e2e-v2 && npm run preview -- --host 127.0.0.1 --port 4197 --strictPort --outDir dist-e2e-v2',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120000,
    env: { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: key, VITE_OUTBOX_ENABLED: 'true',
      VITE_MIXED_STORAGE_ENABLED: 'true', VITE_NORMALIZED_STORAGE_ENABLED: 'true',
      VITE_STORAGE_CONTRACT_GATE_ENABLED: 'true', VITE_NEW_HOUSEHOLDS_V2: 'true',
      VITE_STRUCTURED_RECIPE_EDITING: 'true',
      VITE_PRIVATE_REALTIME_ENABLED: ephemeral ? 'true' : 'false' }
  }
});
