import { randomUUID } from 'node:crypto';
import { readCloudEnvironment } from './environment.mjs';

export function createCloudFixture(env, createClient) {
  const { url, key } = readCloudEnvironment(env);
  const secret = env.E2E_SUPABASE_SECRET_KEY?.trim();
  if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(secret ?? '')) {
    throw new Error('Cloud fixtures require a test project secret key.');
  }
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const admin = createClient(url, secret, options);
  const ids = [];
  const prefix = `e2e-${randomUUID()}`;
  const check = (result, operation) => {
    if (result.error) throw new Error(`${operation} failed (${result.error.code ?? result.error.status ?? 'unknown'}).`);
    return result.data;
  };
  async function user(role) {
    const email = `${prefix}-${role}@example.com`;
    const password = `E2e!${randomUUID()}`;
    const created = check(await admin.auth.admin.createUser({ email, password, email_confirm: true }), 'Create fixture user');
    ids.push(created.user.id);
    const client = createClient(url, key, options);
    check(await client.auth.signInWithPassword({ email, password }), 'Sign in fixture user');
    return { id: created.user.id, email, password, client };
  }
  async function household(owner, suffix) {
    const name = `${prefix}-${suffix}`;
    const id = check(await owner.client.rpc('create_household', { household_name: name }), 'Create fixture household');
    const row = check(await owner.client.from('households').select('id,join_code').eq('id', id).single(), 'Read fixture household');
    return { id, name, joinCode: row.join_code };
  }
  async function setup() {
    const a = await user('a');
    const b = await user('b');
    const c = await user('c');
    const shared = await household(a, 'shared');
    const joined = check(await b.client.rpc('join_household', { invite_code: shared.joinCode }), 'Join fixture household');
    if (joined !== shared.id) throw new Error('Unexpected joined household.');
    const isolated = await household(c, 'isolated');
    return { a, b, c, shared, isolated };
  }
  async function cleanup() {
    const cleanupErrors = [];
    for (const id of [...ids].reverse()) {
      try {
        check(await admin.auth.admin.deleteUser(id), 'Delete fixture user');
        ids.splice(ids.indexOf(id), 1);
      } catch (error) {
        cleanupErrors.push(new Error(`Cleanup failed for fixture user ${id}.`, { cause: error }));
      }
    }
    if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'Cloud fixture cleanup failed.');
  }
  return { setup, cleanup };
}

export async function withCloudHouseholds(env, createClient, run) {
  const fixture = createCloudFixture(env, createClient);
  try {
    return await run(await fixture.setup());
  } finally {
    await fixture.cleanup();
  }
}
