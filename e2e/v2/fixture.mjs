import { randomUUID } from 'node:crypto';
import { mkdir, readFile, open } from 'node:fs/promises';
import { test as base, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { readV2Environment, isEphemeralCi } from './environment.mjs';
import { fixtureSession, hydrateFixturePage, reuseFixtureSessions } from './fixture-session.mjs';
import { createAuthPacer } from './auth-pacer.mjs';

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
// Host rate limit is shared across workers in this run. A timestamp belongs
// to the same disposable pool as account leases and survives worker restarts.
const poolFile = process.env.E2E_V2_FIXTURE_FILE;
const ephemeral = isEphemeralCi(process.env);
const admitAuth = createAuthPacer({
  stateFile: ephemeral ? process.env.E2E_V2_LOCAL_PACING_FILE : poolFile ? poolFile + '.auth-pacing' : null,
  // This is a throwaway loopback Auth configured for 600 requests/5 min;
  // 600 ms admits at most 500 requests/5 min across its workers.
  ...(ephemeral ? { intervalMs: 600 } : {})
});
let authCount = 0;
let authWaitMs = 0;
export async function paceAuthAttempt() {
  authWaitMs += await admitAuth();
  authCount += 1;
}

const check = (result, operation) => {
  if (result.error) throw new Error(`${operation} failed (${result.error.code ?? result.error.status ?? 'unknown'}).`);
  return result.data;
};

async function leaseAccounts(file, url) {
  const { projectUrl, groups } = JSON.parse(await readFile(file, 'utf8'));
  if (projectUrl !== url || !Array.isArray(groups) || groups.length === 0) {
    throw new Error('Account pool does not match the approved test project.');
  }
  const emails = new Set();
  for (const group of groups) {
    if (!Array.isArray(group) || group.length !== 3 || group.some(account =>
      !/^dotqa-v2-[a-f0-9]{12}-[0-9]+-[abc]@example\.com$/.test(account?.email ?? '') ||
      typeof account?.password !== 'string' || account.password.length < 20)) {
      throw new Error('Account pool must contain triples of dedicated synthetic accounts.');
    }
    for (const { email } of group) {
      if (emails.has(email)) throw new Error('Account pool contains a duplicate.');
      emails.add(email);
    }
  }
  const leases = file + '.leases';
  await mkdir(leases, { recursive: true, mode: 0o700 });
  for (const group of groups) {
    try {
      // Exclusive create survives worker restarts and prevents cross-run fixture reuse.
      const lease = await open(leases+'/'+group[0].email, 'wx', 0o600);
      await lease.close();
      return group;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('No unused synthetic account groups remain. Provision a fresh pool.');
}

async function cleanRecipeFiles({ id, owner }) {
  // Supabase object bytes must be removed through Storage, not by deleting SQL metadata.
  const bucket = owner.client.storage.from('household-files');
  const folder = id+'/recipes';
  const paths = [];
  for (let offset=0; ; offset+=100) {
    const entries = check(await bucket.list(folder, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }), 'List synthetic recipe files');
    paths.push(...entries.filter(entry => entry.id && !entry.name.includes('/') && entry.name !== '..')
      .map(entry => folder+'/'+entry.name));
    if (entries.length < 100) break;
  }
  for (let i=0; i<paths.length; i+=100) check(await bucket.remove(paths.slice(i,i+100)), 'Delete synthetic recipe files');
}

async function provision({ url, key, secret, accountsFile, ephemeral }, provide, topology = 'all') {
  const admin = secret ? createClient(url, secret, options) : null;
  const pooled = admin ? null : await leaseAccounts(accountsFile, url);
  const userIds = [];
  const homes = [];
  const failures = [];
  const prefix = 'e2e-v2-'+randomUUID();

  async function user(role, index) {
    const { email, password } = pooled?.[index] ?? {
      email: `${prefix}-${role}@example.com`, password: 'E2e!'+randomUUID()
    };
    if (admin) {
      const fixture = check(await admin.auth.admin.createUser({ email, password, email_confirm: true }), 'Create synthetic user');
      userIds.push(fixture.user.id);
    }
    const client = createClient(url, key, options);
    await paceAuthAttempt();
    const auth = check(await client.auth.signInWithPassword({ email, password }), 'Sign in synthetic user');
    return { id: auth.user.id, email, password, client };
  }

  async function household(owner, suffix) {
    const name = `${prefix}-${suffix}`;
    const id = check(await owner.client.rpc('create_normalized_household', { household_name: name }), 'Create v2 fixture household');
    homes.push({ id, name, createdBy: owner.id, owner });
    const row = check(await owner.client.from('households').select('join_code').eq('id', id).single(), 'Read fixture invite');
    return { id, name, joinCode: row.join_code };
  }

  try {
    const a = await user('a', 0);
    const b = ['all', 'pair', 'fresh'].includes(topology) ? await user('b', 1) : null;
    const c = ['all', 'outsider'].includes(topology) ? await user('c', 2) : null;
    if (topology === 'fresh' || topology === 'fresh-owner') {
      // The onboarding scenario creates its own household through the browser.
      await provide({ a, b, name: prefix+'-onboarding', trackHome: id => homes.push({
        id, name: prefix+'-onboarding', createdBy: a.id, owner: a
      }) });
    } else {
      const shared = await household(a, 'shared');
      if (b) check(await b.client.rpc('join_household', { invite_code: shared.joinCode }), 'Join fixture household');
      const isolated = c ? await household(c, 'isolated') : null;
      await provide({ a, b, c, shared, isolated });
    }
  } catch (error) {
    failures.push(error);
  } finally {
    for (const home of homes) {
      try { await cleanRecipeFiles(home); } catch (error) { failures.push(error); }
    }
    if (admin) {
      // The fresh baseline revokes service_role privileges on household tables.
      // In the disposable stack, deleting only the synthetic Auth owner
      // cascades to its own created homes; the runner verifies zero rows at
      // the end. Never broaden application table grants for fixture cleanup.
      for (const h of ephemeral ? [] : homes.reverse()) {
        try {
          check(await admin.from('households').delete().eq('id',h.id).eq('name',h.name).eq('created_by',h.createdBy), 'Delete fixture household');
        } catch (error) { failures.push(error); }
      }
      for (const id of userIds.reverse()) {
        try { check(await admin.auth.admin.deleteUser(id), 'Delete fixture user'); }
        catch (error) { failures.push(error); }
      }
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'v2 fixture setup, test or cleanup failed.');
}

function fixtureFor(topology) {
  // eslint-disable-next-line no-empty-pattern
  return [async ({}, use) => provision(readV2Environment(process.env), use, topology), { timeout: 90000 }];
}
export const test = base.extend({
  households: fixtureFor('all'),
  ownerHousehold: fixtureFor('owner'),
  pairedHousehold: fixtureFor('pair'),
  householdWithOutsider: fixtureFor('outsider'),
  freshUsers: fixtureFor('fresh'),
  freshOwner: fixtureFor('fresh-owner')
});
export { expect };
test.beforeEach(() => { authCount = 0; authWaitMs = 0; });
test.afterEach(async ({}, info) => { // eslint-disable-line no-empty-pattern
  info.annotations.push({ type: 'v2-auth-attempts', description: String(authCount) });
  info.annotations.push({ type: 'v2-auth-wait-ms', description: String(Math.round(authWaitMs)) });
});

export async function authenticate(page, account, { keyboard = false } = {}) {
  await page.goto('/');
  const email = page.getByLabel('E-Mail-Adresse', { exact: true });
  const password = page.getByLabel('Passwort', { exact: true });
  try {
    if (keyboard) {
      const signup = page.getByRole('button', { name: 'Konto erstellen', exact: true });
      await signup.focus();
      await signup.press('Space');
      await expect(page.getByRole('button', { name: 'Registrieren', exact: true })).toBeVisible();
      await expect(password).toHaveAttribute('autocomplete', 'new-password');
      await password.focus();
      await password.pressSequentially('Fiktives Passwort');
      await expect(password).toHaveValue('Fiktives Passwort');
      await password.clear();
      const existing = page.getByRole('button', { name: 'Ich habe bereits ein Konto', exact: true });
      await existing.focus();
      await existing.press('Enter');
      await expect(password).toHaveAttribute('autocomplete', 'current-password');
    }
    await email.fill(account.email);
    await password.fill(account.password);
    await paceAuthAttempt();
    const submit = page.getByRole('button', { name: 'Anmelden', exact: true });
    if (keyboard) { await submit.focus(); await submit.press('Space'); }
    else await submit.click();
    await password.waitFor({ state: 'hidden', timeout: 18000 });
  } catch {
    // Playwright collects a DOM snapshot on failure even when traces are disabled.
    await Promise.allSettled([email, password].map(input => input.fill('', { timeout: 500 })));
    throw new Error('The synthetic account did not sign in through the browser.');
  }
}

async function expectHouseholdReady(page) {
  await expect(page.getByRole('heading', { level: 1, name: 'Heute', exact: true })).toBeVisible({ timeout: 25000 });
  await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 25000 });
}

export async function signInViaUi(page, account, options) {
  await authenticate(page, account, options);
  await expectHouseholdReady(page);
}

const hydratedActors = new WeakSet();
export async function signIn(page, account) {
  if (!reuseFixtureSessions(process.env)) return signInViaUi(page, account);
  if (hydratedActors.has(account)) throw new Error('Fixture session already hydrated; use a genuine UI login for re-authentication.');
  const { url } = readV2Environment(process.env);
  const { session } = check(await account.client.auth.getSession(), 'Read synthetic fixture session');
  const state = fixtureSession({ url, roleId: account.id, session });
  hydratedActors.add(account);
  await hydrateFixturePage(page, state);
  await expectHouseholdReady(page);
}

export async function nav(page, name) {
  await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 25000 });
  if (await page.getByRole('heading', { name, exact: true, level: 1 }).isVisible()) return;
  const button = page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('button', { name, exact: true });
  const more = page.getByRole('button', { name: 'Mehr', exact: true });
  if (!await button.isVisible() && await more.isVisible()) await more.click();
  await button.click();
}

// Expected device-only draft key for a real fixture membership. Keep hosted
// tests on their legacy scope until the experimental rollout is approved.
export async function fixtureReceiptDraftScope({ a, shared }) {
  const scope = [a.id, shared.id];
  if (ephemeral) {
    const result = await a.client.from('household_members').select('membership_id')
      .eq('household_id', shared.id).eq('user_id', a.id).single();
    const member = check(result, 'Read fixture membership instance');
    if (!/^[0-9a-f-]{36}$/i.test(member?.membership_id ?? '')) throw new Error('Invalid fixture membership instance');
    scope.push(member.membership_id);
  }
  return JSON.stringify(scope);
}
