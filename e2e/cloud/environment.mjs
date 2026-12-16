export const TEST_SUPABASE_URL = 'https://cyluqruipskptjqddeel.supabase.co';

export function readCloudEnvironment(env) {
  if (env.E2E_SUPABASE_URL !== TEST_SUPABASE_URL) {
    throw new Error('Cloud E2E requires the explicitly approved test project URL.');
  }
  const key = env.E2E_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!key || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) {
    throw new Error('Cloud E2E requires a Supabase publishable key, not a secret key.');
  }
  return { url: TEST_SUPABASE_URL, key };
}
