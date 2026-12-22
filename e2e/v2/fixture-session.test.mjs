import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureSession, hydrateFixturePage, reuseFixtureSessions, v2WorkerCount, V2_TEST_APP_ORIGIN } from './fixture-session.mjs';
import { V2_TEST_SUPABASE_URL } from './environment.mjs';

const user = { id: 'fictional-owner', role: 'authenticated' };
const session = { user, access_token: 'fictional.claim.signature', refresh_token: 'fictional-refresh', expires_at: 300 };
const input = { url: V2_TEST_SUPABASE_URL, roleId: user.id, session, now: 100 };

test('uses actual fixture session and exact test origin without broadening the URL allowlist', () => {
  const state = fixtureSession(input);
  assert.equal(state.origin, V2_TEST_APP_ORIGIN);
  assert.equal(state.key, 'sb-edrkiqpiubobpxwligfi-auth-token');
  assert.deepEqual(JSON.parse(state.value), session);
  for (const unsafe of [
    { ...input, url: 'https://grwqgoxesnylbaicgrgu.supabase.co' },
    { ...input, roleId: 'other-user' },
    { ...input, now: 121 },
    { ...input, session: { ...session, user: { ...user, role: 'service_role' } } },
    { ...input, session: { ...session, access_token: 'sb_secret_no' } },
    { ...input, session: { ...session, refresh_token: '' } }
  ]) assert.throws(() => fixtureSession(unsafe), /safe, fresh authenticated fixture session/);
});

test('hydration uses one-time storage and reload, never a persistent auth init script', async () => {
  const calls = [];
  const page = {
    goto: async url => calls.push(['goto', url]),
    url: () => V2_TEST_APP_ORIGIN + '/',
    evaluate: async (fn, value) => {
      calls.push(['evaluate', typeof fn, value.origin, value.key]);
      return true;
    },
    reload: async () => calls.push(['reload'])
  };
  await hydrateFixturePage(page, fixtureSession(input));
  assert.deepEqual(calls, [
    ['goto', V2_TEST_APP_ORIGIN + '/'],
    ['evaluate', 'function', V2_TEST_APP_ORIGIN, 'sb-edrkiqpiubobpxwligfi-auth-token'],
    ['reload']
  ]);
});

test('rejects arbitrary origins, redirection or a previously authenticated context', async () => {
  const state = fixtureSession(input);
  const page = { goto: async () => {}, url: () => 'https://www.squiroo.app/', evaluate: async () => {
    throw new Error('must not evaluate on production');
  } };
  await assert.rejects(hydrateFixturePage(page, { ...state, origin: 'https://www.squiroo.app' }), /outside/);
  await assert.rejects(hydrateFixturePage(page, state), /redirected/);
  page.url = () => V2_TEST_APP_ORIGIN + '/';
  page.evaluate = async () => false;
  await assert.rejects(hydrateFixturePage(page, state), /already contains/);
  page.evaluate = async () => { throw new Error('fictional-refresh'); };
  await assert.rejects(hydrateFixturePage(page, state), error => {
    assert.equal(error.message, 'Could not hydrate the synthetic fixture session.');
    return true;
  });
});

test('session reuse is opt-in and explicit UI authentication remains default', () => {
  assert.equal(reuseFixtureSessions({}), false);
  assert.equal(reuseFixtureSessions({ E2E_V2_SESSION_MODE: 'ui' }), false);
  assert.equal(reuseFixtureSessions({ E2E_V2_SESSION_MODE: 'fixture' }), true);
  assert.throws(() => reuseFixtureSessions({ E2E_V2_SESSION_MODE: 'mock' }), /Invalid/);
});

test('parallel pilot requires a shared account pool and explicit authenticated-session mode', () => {
  assert.equal(v2WorkerCount({}), 1);
  assert.throws(() => v2WorkerCount({ E2E_V2_WORKERS: '4' }), /two-worker pilot/);
  assert.throws(() => v2WorkerCount({ E2E_V2_WORKERS: '2' }), /shared single-use account pool/);
  assert.throws(() => v2WorkerCount({ E2E_V2_WORKERS: '2', E2E_V2_SESSION_MODE: 'fixture' }), /shared single-use account pool/);
  assert.equal(v2WorkerCount({ E2E_V2_WORKERS: '2', E2E_V2_SESSION_MODE: 'fixture', E2E_V2_FIXTURE_FILE: '/tmp/fictional.json' }), 2);
});
