import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

beforeEach(() => {
  vi.resetModules();
  createClient.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

describe('ARCH-05: Supabase client configuration', () => {
  test.each([
    ['', ''],
    ['https://example.invalid', ''],
    ['', 'fictional-test-key']
  ])('does not initialize a client with incomplete configuration (%s, %s)', async (url, key) => {
    vi.stubEnv('VITE_SUPABASE_URL', url);
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', key);
    const { supabase } = await import('../../src/services/supabaseClient.js');
    expect(supabase).toBeNull();
    expect(createClient).not.toHaveBeenCalled();
  });

  test('initializes exactly one shared client with the existing configuration', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.invalid');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fictional-test-key');
    const client = {};
    createClient.mockReturnValue(client);
    const first = await import('../../src/services/supabaseClient.js');
    const second = await import('../../src/services/supabaseClient.js');
    expect(first.supabase).toBe(client);
    expect(second.supabase).toBe(client);
    expect(createClient).toHaveBeenCalledExactlyOnceWith('https://example.invalid', 'fictional-test-key');
  });
});
