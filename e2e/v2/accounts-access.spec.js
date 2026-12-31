import { test, expect, authenticate, nav, signIn, signInViaUi } from './fixture.mjs';
import { isEphemeralCi, v2ApiUrl } from './environment.mjs';
import { workflowEndpoint, matchesWorkflowRequest } from './workflow-request.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const html = page => page.locator('html');

test('one browser keeps separate household language preferences after logout and copies invites only on request', async ({ context, page, pairedHousehold: households }) => {
  const { a, b, shared } = households;
  await signInViaUi(page, a, { keyboard: true });
  await nav(page, 'Einstellungen');
  const code = page.locator('.settings-code');
  await expect(code).toHaveCount(0);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  await button(page, 'Einladungscode anzeigen').click();
  await expect(code).toHaveText(shared.joinCode);
  await button(page, 'Code kopieren').click();
  await expect(page.getByText('Einladungscode kopiert.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shared.joinCode);
  await button(page, 'Einladungscode verbergen').click();
  await expect(code).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Sprache', exact: true }).selectOption('es');
  await expect(html(page)).toHaveAttribute('lang', 'es');
  await expect(page.getByRole('heading', { name: 'Ajustes', exact: true })).toBeVisible();
  await button(page, 'Cerrar sesión').click();
  await expect(page.getByLabel('Passwort', { exact: true })).toBeVisible();

  await signInViaUi(page, b);
  await nav(page, 'Einstellungen');
  await page.getByRole('combobox', { name: 'Sprache', exact: true }).selectOption('de');
  await expect(html(page)).toHaveAttribute('lang', 'de');
  await expect(code).toHaveCount(0);
  await button(page, 'Abmelden').click();
  await expect(page.getByLabel('Passwort', { exact: true })).toBeVisible();

  await authenticate(page, a);
  await expect(html(page)).toHaveAttribute('lang', 'es');
  await expect(page.getByText('Sincronizado', { exact: true })).toBeVisible({ timeout: 25000 });
  await page.reload();
  await expect(html(page)).toHaveAttribute('lang', 'es');
  await expect(page.getByText('Sincronizado', { exact: true })).toBeVisible({ timeout: 25000 });
});

test('rejects an invalid invite, then handles an expired and revoked session without opening a household', async ({ page, freshOwner: freshUsers }) => {
  await authenticate(page, freshUsers.a);
  await expect(page.getByRole('heading', { name: 'Haushalt einrichten' })).toBeVisible();
  const invite = page.getByLabel('Einladungscode', { exact: true });
  await invite.fill('NOT-A-REAL-INVITE');
  await button(page, 'Beitreten').click();
  await expect(page.getByRole('alert').filter({ hasText: /^Ungültiger Einladungscode\.$/u })).toBeVisible({ timeout: 15000 });
  await expect(invite).toBeEnabled();
  await expect(invite).toHaveValue('NOT-A-REAL-INVITE');
  await expect(page.getByRole('heading', { name: 'Haushalt einrichten' })).toBeVisible();
  const memberships = await freshUsers.a.client.from('household_members').select('household_id').eq('user_id', freshUsers.a.id);
  expect(memberships.error).toBeNull();
  expect(memberships.data).toEqual([]);

  // Revoke the real synthetic account's refresh tokens at Supabase. Mark
  // only the browser's real session expiry metadata as elapsed instead of
  // waiting an hour; the SDK then makes a genuine refresh request. We never
  // replace the JWT, fake the response or bypass the application's auth UI.
  const revoked = await freshUsers.a.client.auth.signOut({ scope: 'global' });
  expect(revoked.error).toBeNull();
  const authStorageKey = 'sb-' + new URL(v2ApiUrl()).hostname.split('.')[0] + '-auth-token';
  const expired = await page.evaluate(key => {
    const stored = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!stored?.access_token || !stored?.refresh_token) return false;
    stored.expires_at = Math.floor(Date.now() / 1000) - 60;
    localStorage.setItem(key, JSON.stringify(stored));
    return true;
  }, authStorageKey);
  expect(expired).toBe(true);
  const refresh = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.origin === v2ApiUrl() && url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token';
  }, { timeout: 20000 });
  await page.reload();
  expect((await refresh).ok()).toBe(false);
  await expect(page.getByLabel('Passwort', { exact: true })).toBeVisible({ timeout: 20000 });
  await authenticate(page, freshUsers.a);
  await expect(page.getByRole('heading', { name: 'Haushalt einrichten' })).toBeVisible();
});

test('closing a tab before its first shopping write is dispatched preserves the queued item', async ({ page, context, ownerHousehold: households }) => {
  const { a } = households;
  const name = 'Fixture persisted after closing tab';
  const workflow = 'add_normalized_manual_shopping_item';
  const mutation = workflowEndpoint(workflow);
  await signIn(page, a);
  await nav(page, 'Einkaufsliste');

  const pendingRequest = page.waitForRequest(request => matchesWorkflowRequest(request, workflow));
  await page.route(mutation, async route => {
    if (!matchesWorkflowRequest(route.request(), workflow)) return route.continue();
    // Admission has saved the operation locally; never send its first attempt.
    await context.setOffline(true);
    await route.abort('internetdisconnected').catch(() => undefined);
  });
  const baseURL = new URL(page.url()).origin;
  await page.getByRole('textbox', { name: 'Produkt hinzufügen', exact: true }).fill(name);
  await button(page, 'Hinzufügen').click();
  const first = await pendingRequest;
  const operationId = first.postDataJSON().p_operation_id;
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await page.close();

  const reopened = await context.newPage();
  const recovered = reopened.waitForResponse(response => matchesWorkflowRequest(response.request(), workflow) && response.request().postDataJSON()?.p_operation_id === operationId);
  try {
    await context.setOffline(false);
    await reopened.goto(baseURL);
    expect(await (await recovered).json()).toMatchObject({
      action: 'add_normalized_manual_shopping_item', replayed: false, shoppingId: 'manual-shopping:' + operationId
    });
    await nav(reopened, 'Einkaufsliste');
    await expect(button(reopened, name + ' abhaken')).toHaveCount(1);
  } finally { await context.setOffline(false); }
});

test('owner rotates and disables an invitation while existing members keep access', async ({ page, households }) => {
  const { a, b, c, shared } = households;
  await signIn(page, a);
  await nav(page, 'Einstellungen');
  await button(page, 'Einladungscode anzeigen').click();
  await expect(page.locator('.settings-code')).toHaveText(shared.joinCode);
  await button(page, 'Einladungscode erneuern').click();
  await button(page, 'Abbrechen').click();
  expect((await a.client.rpc('get_household_invitation', { p_household_id: shared.id })).data).toMatchObject({ role: 'owner', code: shared.joinCode });
  await button(page, 'Einladungscode erneuern').click();
  const membership = isEphemeralCi(process.env)
    ? (await a.client.rpc('get_household_membership', { p_household_id: shared.id })).data.members.find(member => member.self).id : null;
  const rpcRequest = membership ? page.waitForRequest(request => request.method() === 'POST' &&
    request.url().endsWith('/rpc/membership_change_household_invitation')) : null;
  await button(page, 'Bestätigen').click();
  if (rpcRequest) expect((await rpcRequest).postDataJSON()).toMatchObject({
    p_membership_id: membership, p_household_id: shared.id, p_enable: true
  });
  await expect(page.getByText('Einladung aktualisiert.', { exact: true })).toBeVisible();
  await button(page, 'Einladungscode anzeigen').click();
  const next = await page.locator('.settings-code').textContent();
  expect(next).not.toBe(shared.joinCode);
  expect(next).toMatch(/^[A-F0-9]{32}$/);
  const own = await b.client.rpc('get_household_invitation', { p_household_id: shared.id });
  expect(own.error).toBeNull();
  expect(own.data).toMatchObject({ role: 'member', code: next });
  const denied = await b.client.rpc('change_household_invitation', {
    p_household_id: shared.id, p_expected_revision: own.data.revision, p_enable: false
  });
  expect(denied.error?.code).toBe('42501');
  const unrelated = await c.client.rpc('get_household_invitation', { p_household_id: shared.id });
  expect(unrelated.data).toBeNull();
  const old = await c.client.rpc('join_household', { invite_code: shared.joinCode });
  expect(old.error?.code).toBe('P0001');

  await button(page, 'Einladungen deaktivieren').click();
  await button(page, 'Bestätigen').click();
  await expect(page.getByText('Einladungen sind deaktiviert.', { exact: true })).toBeVisible();
  const revoked = await c.client.rpc('join_household', { invite_code: next });
  expect(revoked.error?.code).toBe('P0001');
  expect((await b.client.rpc('get_household_invitation', { p_household_id: shared.id })).data).toMatchObject({ role: 'member', code: null });
  const existing = await b.client.from('household_items').select('id').eq('household_id', shared.id);
  expect(existing.error).toBeNull();
  expect(existing.data.length).toBeGreaterThan(0);

  await nav(page, 'Übersicht');
  await nav(page, 'Einstellungen');
  await expect(page.getByText('Einladungen sind deaktiviert.', { exact: true })).toBeVisible();
  await button(page, 'Einladung aktivieren').click();
  await button(page, 'Bestätigen').click();
  await expect(page.getByText('Einladung aktualisiert.', { exact: true })).toBeVisible();
  await button(page, 'Einladungscode anzeigen').click();
  const active = await page.locator('.settings-code').textContent();
  expect(active).not.toBe(next);
  expect(active).not.toBe(shared.joinCode);
  expect((await c.client.rpc('join_household', { invite_code: active })).data).toBe(shared.id);
});

test('owner transfers household responsibility without losing shared inventory or membership', async ({ page, households }) => {
  const { a, b, c, shared } = households;
  const before = await a.client.rpc('get_household_membership', { p_household_id: shared.id });
  expect(before.error).toBeNull();
  const from = before.data.members.find(member => member.self);
  const target = before.data.members.find(member => !member.self);
  expect(from.role).toBe('owner');
  expect(target.role).toBe('member');
  expect(Object.keys(target).sort()).toEqual(['id', 'role', 'self']);
  const stranger = await c.client.rpc('get_household_membership', { p_household_id: shared.id });
  expect(stranger.data).toBeNull();
  const priorInventory = await a.client.from('household_items').select('id,data').eq('household_id', shared.id).order('id');
  expect(priorInventory.error).toBeNull();
  expect(priorInventory.data.length).toBeGreaterThan(0);

  await signIn(page, a);
  await nav(page, 'Einstellungen');
  await button(page, 'Mitglieder anzeigen').click();
  await expect(page.getByText(target.id, { exact: true })).toBeVisible();
  await button(page, 'Eigentümerschaft übertragen').click();
  await page.getByRole('group', { name: 'Eigentümerschaft übertragen' }).getByRole('button', { name: 'Abbrechen' }).click();
  await expect(button(page, 'Eigentümerschaft übertragen')).toBeVisible();
  expect((await a.client.rpc('get_household_membership', { p_household_id: shared.id })).data).toEqual(before.data);
  await button(page, 'Eigentümerschaft übertragen').click();
  await button(page, 'Übertragung bestätigen').click();
  await expect(page.getByText('Eigentümerschaft übertragen. Du bleibst Mitglied.', { exact: true })).toBeVisible();
  await expect(page.getByText('Deine Rolle: Mitglied', { exact: true })).toBeVisible();
  await expect(button(page, 'Einladungscode erneuern')).toHaveCount(0);

  const changed = await b.client.rpc('get_household_membership', { p_household_id: shared.id });
  expect(changed.error).toBeNull();
  expect(changed.data.members).toEqual(expect.arrayContaining([
    { id: from.id, role: 'member', self: false },
    { id: target.id, role: 'owner', self: true }
  ]));
  const ownerReference = await b.client.from('households').select('created_by').eq('id', shared.id).single();
  expect(ownerReference.data?.created_by).toBe(b.id);
  const formerDenied = await a.client.rpc('transfer_household_ownership', {
    p_household_id: shared.id, p_expected_revision: changed.data.revision, p_target_membership_id: from.id
  });
  expect(formerDenied.error?.code).toBe('42501');
  expect((await a.client.from('household_items').select('id,data').eq('household_id', shared.id).order('id')).data).toEqual(priorInventory.data);
  expect((await b.client.from('household_items').select('id,data').eq('household_id', shared.id).order('id')).data).toEqual(priorInventory.data);

  // Restore fixture ownership for teardown, with the fresh revision and
  // original member instance (not an Auth user ID or an email).
  const restored = await b.client.rpc('transfer_household_ownership', {
    p_household_id: shared.id, p_expected_revision: changed.data.revision, p_target_membership_id: from.id
  });
  expect(restored.error).toBeNull();
  expect(restored.data.members).toEqual(expect.arrayContaining([
    { id: from.id, role: 'owner', self: false },
    { id: target.id, role: 'member', self: true }
  ]));
});
