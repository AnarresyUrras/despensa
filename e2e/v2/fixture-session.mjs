import { readV2Environment, isEphemeralCi, V2_TEST_SUPABASE_URL } from './environment.mjs';

export const V2_TEST_APP_ORIGIN = 'http://127.0.0.1:4197';
const minimumLifetime = 180;

/** Prepare the same session shape Supabase JS normally persists after real
 * password authentication. Never fabricate a JWT or use an administrative
 * credential. Only the exact isolated test project and local test UI qualify.
 * Keep the session in runner/browser memory; no artifact or trace is allowed.
 */
export function fixtureSession({ url, roleId, session, env = process.env, now = Math.floor(Date.now() / 1000) }) {
  const validatedUrl = isEphemeralCi(env) ? readV2Environment(env, { fixtures: false }).url : V2_TEST_SUPABASE_URL;
  if (url !== validatedUrl ||
      typeof roleId !== 'string' || roleId.length === 0 ||
      session?.user?.id !== roleId ||
      session.user.role !== 'authenticated' ||
      typeof session.access_token !== 'string' ||
      !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(session.access_token) ||
      typeof session.refresh_token !== 'string' || !session.refresh_token ||
      !Number.isFinite(session.expires_at) || session.expires_at - now < minimumLifetime) {
    throw new Error('No safe, fresh authenticated fixture session is available.');
  }
  // The installed, locked supabase-js SDK uses this project-specific default
  // storage key. Tests continue to exercise RLS, Realtime and actual RPC writes
  // using the actor's real authenticated session.
  return { origin: V2_TEST_APP_ORIGIN,
    key: 'sb-' + new URL(url).hostname.split('.')[0] + '-auth-token',
    value: JSON.stringify(session) };
}

/** A fresh browser context belongs to a single test. Hydrate only once, on
 * the verified local application origin. Do not install an init script that
 * would recreate an authenticated session after logout or on reload.
 */
export async function hydrateFixturePage(page, sessionState) {
  if (sessionState.origin !== V2_TEST_APP_ORIGIN) {
    throw new Error('Refusing to hydrate outside the isolated test UI.');
  }
  await page.goto(sessionState.origin + '/');
  if (new URL(page.url()).origin !== sessionState.origin) {
    throw new Error('The isolated test UI redirected unexpectedly.');
  }
  let installed;
  try {
    installed = await page.evaluate(({ origin, key, value }) => {
      if (location.origin !== origin || localStorage.getItem(key) !== null) return false;
      localStorage.setItem(key, value);
      return true;
    }, sessionState);
  } catch {
    // Do not forward browser exception details that might contain credentials.
    throw new Error('Could not hydrate the synthetic fixture session.');
  }
  if (!installed) throw new Error('The browser context already contains authentication state or is not isolated.');
  await page.reload();
}

export function reuseFixtureSessions(env) {
  const mode = env.E2E_V2_SESSION_MODE ?? 'ui';
  if (!['ui', 'fixture'].includes(mode)) throw new Error('Invalid v2 session mode.');
  return mode === 'fixture';
}

export function v2WorkerCount(env) {
  const workers = env.E2E_V2_WORKERS ?? '1';
  if (isEphemeralCi(env)) {
    if (!['1', '2', '4'].includes(workers) || !reuseFixtureSessions(env)) throw new Error('Ephemeral CI allows 1, 2 or 4 workers with real fixture-session mode.');
    return Number(workers);
  }
  if (!['1', '2'].includes(workers)) throw new Error('Use one worker or the measured two-worker pilot.');
  if (workers === '2' && (!reuseFixtureSessions(env) || !env.E2E_V2_FIXTURE_FILE?.trim())) {
    throw new Error('Two workers require fixture-session mode and a shared single-use account pool.');
  }
  return Number(workers);
}
