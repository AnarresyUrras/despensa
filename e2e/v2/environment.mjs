// Do not allow arbitrary URLs: browser tests create accounts and write fixtures.
export const V2_TEST_SUPABASE_URL = 'https://edrkiqpiubobpxwligfi.supabase.co';
export const V2_EPHEMERAL_SUPABASE_URL = 'http://127.0.0.1:54321';

export function isEphemeralCi(env) {
  return env.E2E_V2_TARGET === 'ephemeral-ci' &&
    env.CI === 'true' && env.GITHUB_ACTIONS === 'true' &&
    /^squiroo-v2-ci-\d+-\d+$/u.test(env.E2E_V2_LOCAL_RUN_ID ?? '') &&
    typeof env.RUNNER_TEMP === 'string' && env.RUNNER_TEMP.startsWith('/') &&
    env.E2E_V2_LOCAL_PACING_FILE === env.RUNNER_TEMP + '/' + env.E2E_V2_LOCAL_RUN_ID + '.auth-pacing' &&
    env.E2E_V2_SUPABASE_URL === V2_EPHEMERAL_SUPABASE_URL;
}

export function readV2Environment(env, { fixtures = true } = {}) {
  const ephemeral = isEphemeralCi(env);
  if ((env.E2E_V2_TARGET && env.E2E_V2_TARGET !== 'hosted' && !ephemeral) ||
      (!ephemeral && env.E2E_V2_SUPABASE_URL !== V2_TEST_SUPABASE_URL)) {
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
  if (ephemeral && accountsFile) throw new Error('Ephemeral CI requires its own disposable admin, not a hosted account pool.');
  return { url: ephemeral ? V2_EPHEMERAL_SUPABASE_URL : V2_TEST_SUPABASE_URL,
    key, secret, accountsFile, ephemeral };
}

export function v2ApiUrl() {
  return readV2Environment(process.env, { fixtures: false }).url;
}
