// Do not allow arbitrary URLs: browser tests create accounts and write fixtures.
export const V2_TEST_SUPABASE_URL = 'https://edrkiqpiubobpxwligfi.supabase.co';

export function readV2Environment(env, { fixtures = true } = {}) {
  if (env.E2E_V2_SUPABASE_URL !== V2_TEST_SUPABASE_URL) {
    throw new Error('Playwright v2 requires the approved, isolated test project URL.');
  }
  const key = env.E2E_V2_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? '')) {
    throw new Error('Playwright v2 requires a test publishable key, not a secret key.');
  }
  const secret = env.E2E_V2_SUPABASE_SECRET_KEY?.trim();
  const accountsFile = env.E2E_V2_FIXTURE_FILE?.trim();
  if (fixtures && (Boolean(secret) === Boolean(accountsFile) ||
      (secret && (!/^sb_secret_[A-Za-z0-9_-]+$/.test(secret) || key === secret)))) {
    throw new Error('Supply exactly one fixture source: the test secret key or an isolated account pool file.');
  }
  return { url: V2_TEST_SUPABASE_URL, key, secret, accountsFile };
}
