import { randomUUID } from 'node:crypto';
import { test, expect, signIn, signInViaUi, nav } from './fixture.mjs';
import { isEphemeralCi } from './environment.mjs';

const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const button = (page, name) => page.getByRole('button', { name, exact: true });
const notices = (page, kind) => page.locator('.notification-item[data-category="' + kind + '"]');
async function rows(query) {
  const { data, error } = await query;
  expect(error).toBeNull();
  return data;
}
async function rpc(client, functionName, args) {
  const { data, error } = await client.rpc(functionName, args);
  expect(error, functionName).toBeNull();
  return data;
}

test('v2 notification center synchronizes personal state, isolates households, routes exact stock and resolves obsolete reminders', async ({ page, browser, households }) => {
  const { a, b, c, shared } = households;
  const hid = shared.id;
  const locations = await rows(a.client.from('household_items').select('id,data').eq('household_id', hid).eq('kind', 'location'));
  const cabinet = locations.find(location => location.data.type === 'cabinet' && location.data.number === 1);
  const created = await rpc(a.client, 'create_normalized_manual_stock', {
    p_household_id: hid, p_operation_id: randomUUID(), p_payload: {
      name: 'Hinweis-Bohnen', ean: '', locationId: cabinet.id, freezerLayoutId: null, freezerBoxId: null,
      stockUnit: 'cans', packSize: 400, packUnit: 'g', closed: 3, opened: 0,
      openedRemaining: null, remainingEstimated: false, min: 4, expiry: day()
    }
  });
  const stockId = created.stockId;
  await rpc(a.client, 'save_inventory_consumption_rule_checked', {
    p_household_id: hid, p_stock_id: stockId, p_expected_unit: 'cans', p_expected_revision: null,
    p_rule: { startDate: day(), quantity: 1, interval: 1, intervalUnit: 'day', minimumStock: 7, enabled: true, notificationsEnabled: true }
  });
  // The first product is already a derived shopping requirement (3 < min 4).
  // A separate product has only a consumption-rule threshold so the test
  // genuinely exercises the explicit restock creation path as well.
  const restockOnly = await rpc(a.client, 'create_normalized_manual_stock', {
    p_household_id: hid, p_operation_id: randomUUID(), p_payload: {
      name: 'Hinweis-Linsen', ean: '', locationId: cabinet.id, freezerLayoutId: null, freezerBoxId: null,
      stockUnit: 'cans', packSize: 400, packUnit: 'g', closed: 3, opened: 0,
      openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
    }
  });
  const restockStockId = restockOnly.stockId;
  await rpc(a.client, 'save_inventory_consumption_rule_checked', {
    p_household_id: hid, p_stock_id: restockStockId, p_expected_unit: 'cans', p_expected_revision: null,
    p_rule: { startDate: day(), quantity: 1, interval: 1, intervalUnit: 'day', minimumStock: 7, enabled: true, notificationsEnabled: true }
  });
  const restockNotice = name => notices(page, 'restock').filter({
    has: page.getByRole('heading', { name, exact: true })
  });
  const overlap = restockNotice('Hinweis-Bohnen');
  const explicitRestock = restockNotice('Hinweis-Linsen');
  const readShopping = () => rows(a.client.from('household_items').select('id,data').eq('household_id', hid).eq('kind', 'shopping'));
  const scopedRequests = [], legacyWrites = [];
  if (isEphemeralCi(process.env)) {
    page.on('request', request => {
      if (request.method() !== 'POST') return;
      const path = new URL(request.url()).pathname;
      if (/\/rpc\/membership_write_notification_/u.test(path)) scopedRequests.push({ path, payload: request.postDataJSON() });
      if (/\/rest\/v1\/notification_(preferences|personal_state)$/u.test(path)) legacyWrites.push(path);
    });
  }
  await signIn(page, a);
  await nav(page, 'Benachrichtigungen');
  await expect(notices(page, 'expiry')).toHaveCount(1);
  await expect(notices(page, 'restock')).toHaveCount(2);
  await expect(notices(page, 'low')).toHaveCount(0);
  await button(notices(page, 'expiry'), 'Öffnen').click();
  await expect(page.locator('[data-notification-stock="' + encodeURIComponent(stockId) + '"]')).toBeFocused();
  await nav(page, 'Benachrichtigungen');
  await expect(overlap.getByText('Auf der Einkaufsliste', { exact: true })).toBeVisible();
  await expect(button(overlap, 'Auf die Einkaufsliste')).toHaveCount(0);
  await expect(button(explicitRestock, 'Auf die Einkaufsliste')).toBeEnabled();
  expect((await readShopping()).filter(row => row.id.startsWith('restock:'))).toEqual([]);

  // The overlap is visible as exactly one automatic requirement, not a
  // second persisted restock row. The second product is not yet listed.
  await nav(page, 'Einkaufsliste');
  await expect(button(page, 'Hinweis-Bohnen abhaken')).toHaveCount(1);
  await expect(button(page, 'Hinweis-Linsen abhaken')).toHaveCount(0);
  await nav(page, 'Benachrichtigungen');
  await button(explicitRestock, 'Auf die Einkaufsliste').click();
  await expect(explicitRestock.getByText('Auf der Einkaufsliste', { exact: true })).toBeVisible();
  await expect(overlap.getByText('Auf der Einkaufsliste', { exact: true })).toBeVisible();
  const persistedRestock = (await readShopping()).filter(row => row.id.startsWith('restock:'));
  expect(persistedRestock).toHaveLength(1);
  expect(persistedRestock[0].data).toMatchObject({ stockId: restockStockId, done: false });
  const stockRows = await rows(a.client.from('household_items').select('id,data').eq('household_id', hid).eq('kind', 'stock'));
  expect(stockRows.filter(row => [stockId, restockStockId].includes(row.id)).map(row => row.data.closed)).toEqual([3, 3]);
  await nav(page, 'Einkaufsliste');
  await expect(button(page, 'Hinweis-Bohnen abhaken')).toHaveCount(1);
  await expect(button(page, 'Hinweis-Linsen abhaken')).toHaveCount(1);
  await nav(page, 'Benachrichtigungen');
  await button(notices(page, 'expiry'), '24 Stunden zurückstellen').click();
  await expect(notices(page, 'expiry')).toHaveCount(0);
  await page.reload();
  await nav(page, 'Benachrichtigungen');
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('snoozed');
  await expect(notices(page, 'expiry')).toHaveCount(1);
  const personal = await rows(a.client.from('notification_personal_state').select('*').eq('household_id', hid));
  expect(personal).toHaveLength(1);
  expect(personal[0]).toMatchObject({ user_id: a.id, status: 'snoozed' });
  expect(await rows(b.client.from('notification_personal_state').select('*').eq('household_id', hid))).toEqual([]);
  expect(await rows(c.client.from('notification_personal_state').select('*').eq('household_id', hid))).toEqual([]);
  const forbidden = await b.client.from('notification_personal_state').upsert({ household_id: hid,
    user_id: a.id, notification_key: personal[0].notification_key, status: 'read', snoozed_until: null });
  expect(forbidden.error).not.toBeNull();
  const foreign = await c.client.from('notification_preferences').insert({ household_id: hid, user_id: c.id });
  expect(foreign.error).not.toBeNull();

  const otherDevice = await browser.newContext({ baseURL: new URL(page.url()).origin, locale: 'de-DE' });
  try {
    const second = await otherDevice.newPage();
    await signInViaUi(second, a);
    await nav(second, 'Benachrichtigungen');
    await second.getByRole('combobox', { name: 'Status', exact: true }).selectOption('snoozed');
    await expect(notices(second, 'expiry')).toHaveCount(1);
    await button(notices(second, 'expiry'), 'Wieder anzeigen').click();
    await second.getByRole('combobox', { name: 'Status', exact: true }).selectOption('active');
    await expect(notices(second, 'expiry')).toHaveCount(1);
    await page.bringToFront();
    await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('active');
    await expect(notices(page, 'expiry')).toHaveCount(1, { timeout: 25_000 });
  } finally { await otherDevice.close(); }

  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin, locale: 'de-DE' });
  try {
    const peer = await peerContext.newPage();
    await signIn(peer, b);
    await nav(peer, 'Benachrichtigungen');
    await expect(notices(peer, 'expiry')).toHaveCount(1);
    await page.bringToFront();
    await page.getByText('Benachrichtigungen einstellen', { exact: true }).click();
    await page.getByRole('checkbox', { name: 'MHD / Verbrauchsdatum' }).uncheck();
    await button(page, 'Einstellungen speichern').click();
    await expect(notices(page, 'expiry')).toHaveCount(0);
    expect(await rows(b.client.from('notification_preferences').select('*').eq('household_id', hid))).toEqual([]);
    if (isEphemeralCi(process.env)) {
      const pin = (await rows(a.client.from('household_members').select('membership_id').eq('household_id', hid).eq('user_id', a.id).single())).membership_id;
      expect(scopedRequests).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: '/rest/v1/rpc/membership_write_notification_state', payload: expect.objectContaining({ p_household_id: hid, p_membership_id: pin, p_status: 'snoozed' }) }),
        expect.objectContaining({ path: '/rest/v1/rpc/membership_write_notification_preferences', payload: expect.objectContaining({ p_household_id: hid, p_membership_id: pin, p_expiry: false }) })
      ]));
      expect(scopedRequests.every(request => !Object.hasOwn(request.payload, 'p_user_id'))).toBe(true);
      expect(legacyWrites).toEqual([]);
    }
    await expect(notices(peer, 'expiry')).toHaveCount(1);
    await rpc(a.client, 'adjust_normalized_closed_stock', { p_household_id: hid, p_operation_id: randomUUID(), p_payload: { stockId, delta: -3 } });
    await expect(notices(peer, 'expiry')).toHaveCount(0, { timeout: 10_000 });
    expect((await rows(a.client.from('household_items').select('data').eq('household_id', hid).eq('id', stockId).single())).data.closed).toBe(0);
  } finally { await peerContext.close(); }
});

test('v2 freezer and verified relevant promotion reminders navigate to exact entities without mutations', async ({ page, ownerHousehold }) => {
  const { a, shared } = ownerHousehold;
  const hid = shared.id;
  const locations = await rows(a.client.from('household_items').select('id,data').eq('household_id', hid).eq('kind', 'location'));
  const cabinet = locations.find(location => location.data.type === 'cabinet');
  const mealId = randomUUID();
  await rpc(a.client, 'create_normalized_freezer_batch', {
    p_household_id: hid, p_operation_id: mealId, p_payload: {
      meal: { id: mealId, name: 'Alter Hinweis-Eintopf', date: '2025-01-01', portions: 3,
        small: 0, location: 'Großer Gefrierschrank', box: '', category: '',
        photoPath: '', pdfPath: '', recipeUrl: '', recipeText: '', ingredients: [] }
    }
  });
  const product = { id: 'product-' + randomUUID(), name: 'Historischer Hinweispreis', ean: '', categoryId: null,
    defaultLocationId: cabinet.id, stockUnit: 'packages', packSize: 400, packUnit: 'g' };
  const offer = { usualCents: 320, targetCents: 277, observations: [
    { id: randomUUID(), date: day(), shop: 'Rewe', size: 400, unit: 'g', amountCents: 250 }
  ] };
  await rpc(a.client, 'mutate_normalized_catalog_offer', { p_household_id: hid, p_operation_id: randomUUID(),
    p_payload: { id: product.id, expectedProduct: null, expectedOffer: null, product, offer } });
  await rpc(a.client,'add_normalized_manual_shopping_item',{p_household_id:hid,p_operation_id:randomUUID(),
    p_payload:{name:product.name}});
  const promotionId = randomUUID();
  await rpc(a.client,'save_active_promotion',{p_household_id:hid,p_id:promotionId,p_expected_revision:0,
    p_data:{productId:product.id,shop:'Rewe Aktionsmarkt',date:day(),validFrom:day(),validUntil:day(),source:'Fiktiver Prospekt',
      amountCents:250,size:400,unit:'g',active:true}});
  const before = await rows(a.client.from('household_items').select('id,data').eq('household_id', hid).order('id'));
  await signIn(page, a);
  await nav(page, 'Benachrichtigungen');
  await expect(notices(page, 'freezer')).toHaveCount(1);
  await expect(notices(page, 'freezer').getByText(/keine Aussage zur Lebensmittelsicherheit/u)).toBeVisible();
  await button(notices(page, 'freezer'), 'Öffnen').click();
  await expect(page.locator('[data-freezer-meal-id="' + mealId + '"]')).toBeFocused();
  await nav(page, 'Benachrichtigungen');
  await expect(notices(page, 'offer')).toHaveCount(1);
  await expect(notices(page, 'offer').getByText(/Rewe Aktionsmarkt.*Verfügbarkeit im Markt prüfen/u)).toBeVisible();
  await button(notices(page, 'offer'), 'Öffnen').click();
  await expect(page.locator('[data-notification-promotion="' + encodeURIComponent(promotionId) + '"]')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Aktuelle Angebote', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Preise verfolgen', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Details: ' + product.name })).toBeVisible();
  expect(await rows(a.client.from('household_items').select('id,data').eq('household_id', hid).order('id'))).toEqual(before);
});

test('scoped notification endpoints reject stale and foreign instances and preserve personal preferences', async ({ households }) => {
  test.skip(!isEphemeralCi(process.env), 'Membership guard is not deployed to hosted environments');
  const { a, b, c, shared, isolated } = households;
  async function instance(user, hid) {
    return (await rows(user.client.from('household_members').select('membership_id').eq('household_id', hid).eq('user_id', user.id).single())).membership_id;
  }
  const [ownerId, peerId, outsideId] = await Promise.all([instance(a, shared.id), instance(b, shared.id), instance(c, isolated.id)]);
  const base = { p_household_id: shared.id };
  const old = randomUUID();
  const preference = { p_expiry_days: 8, p_freezer_days: 180, p_offer_days: 30, p_expiry: false, p_freezer: true, p_low: true, p_restock: true, p_offer: true };
  const state = { p_notification_key: 'fictional-notice', p_status: 'read', p_changed_at: new Date().toISOString(), p_snoozed_until: null };
  for (const [name,args] of [
    ['read_notification_preferences', {}], ['read_notification_states', { p_after: null }],
    ['write_notification_preferences', preference], ['write_notification_state', state]
  ]) {
    for (const [actor,pin] of [[a,old], [a,peerId], [b,ownerId], [c,outsideId]]) {
      const result = await actor.client.rpc('membership_' + name, { ...base, ...args, p_membership_id: pin });
      expect(result.error?.code).toBe('42501');
    }
  }
  expect(await rpc(a.client, 'membership_write_notification_preferences', { ...base, ...preference, p_membership_id: ownerId })).toBe(true);
  expect(await rpc(a.client, 'membership_write_notification_state', { ...base, ...state, p_membership_id: ownerId })).toBe(true);
  expect(await rpc(a.client, 'membership_read_notification_preferences', { ...base, p_membership_id: ownerId })).toMatchObject([{ user_id: a.id, expiry_days: 8, expiry: false }]);
  expect(await rpc(a.client, 'membership_read_notification_states', { ...base, p_membership_id: ownerId, p_after: null })).toMatchObject([{ user_id: a.id, notification_key: 'fictional-notice', status: 'read' }]);
  expect(await rpc(a.client, 'membership_read_notification_states', { ...base, p_membership_id: ownerId, p_after: 'fictional-notice' })).toEqual([]);
  expect(await rpc(b.client, 'membership_read_notification_preferences', { ...base, p_membership_id: peerId })).toEqual([]);
  expect(await rpc(b.client, 'membership_read_notification_states', { ...base, p_membership_id: peerId, p_after: null })).toEqual([]);
  // A membership-scoped API cannot be used to write for a different actor.
  expect(await rpc(b.client, 'membership_write_notification_preferences', { ...base, ...preference, p_expiry_days: 2, p_membership_id: peerId })).toBe(true);
  expect(await rpc(a.client, 'membership_read_notification_preferences', { ...base, p_membership_id: ownerId })).toMatchObject([{ user_id: a.id, expiry_days: 8 }]);
});
