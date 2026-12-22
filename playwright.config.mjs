import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4179';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.js',
  testIgnore: '**/v2/**',
  forbidOnly: true,
  workers: 2,
  retries: 0,
  timeout: 30_000,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], locale: 'de-DE' } },
    { name: 'chromium-mobile', use: { ...devices['Pixel 7'], locale: 'de-DE' } }
  ],
  webServer: {
    command: 'npm run build -- --outDir dist-e2e && npm run preview -- --host 127.0.0.1 --port 4179 --strictPort --outDir dist-e2e',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    // Process environment takes precedence over Vite environment files.
    env: {
      VITE_SUPABASE_URL: '',
      VITE_SUPABASE_ANON_KEY: '',
      VITE_OUTBOX_ENABLED: 'false'
    }
  }
});
