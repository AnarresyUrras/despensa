import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.js'],
    include: ['tests/**/*.test.{js,jsx}'],
    // WICHTIG: Tests laufen IMMER im lokalen Modus – nie gegen die echte Supabase-Datenbank,
    // auch wenn in .env echte Zugangsdaten stehen.
    env: {
    VITE_SUPABASE_URL: '',
    VITE_SUPABASE_ANON_KEY: '',
    VITE_OUTBOX_ENABLED: 'false'
  },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      reporter: ['text-summary', 'html']
    }
  }
});
