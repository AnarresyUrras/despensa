import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';
import { isEphemeralCi, v2ApiUrl } from './environment.mjs';
import { matchesWorkflowRequest } from './workflow-request.mjs';
import { createOutboxScope, createInventoryOutboxDraft, outboxScopeKey } from '../../src/services/outbox/operationContract.js';

// Authorization is exercised over the actual private WebSocket, with the
// fixture users' real auth tokens. No service credentials in the client.
const topic = id => 'household-sync:' + id;
async function instance(user, householdId) {
  const result = await user.client.from('household_members').select('membership_id')
    .eq('household_id', householdId).eq('user_id', user.id).single();
  expect(result.error).toBeNull();
  return result.data.membership_id;
}
function subscribe(client, name, received, channels, options = {}) {
  const channel = client.channel(name, { config: { private: true, broadcast: { ack: true, self: true }, ...options } })
    .on('broadcast', { event: 'invalidate' }, message => received.push(message));
  channels.push({ client, channel });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Private channel subscription timed out')), 15000);
    channel.subscribe(status => {
      if (['SUBSCRIBED', 'CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
        clearTimeout(timer);
        resolve({ status, channel });
      }
    });
  });
}

test('private membership topics receive server-only payload-free invalidations and deny other accounts', async ({ households }) => {
  const { a, b, c, shared, isolated } = households;
  const topics = await Promise.all([instance(a, shared.id), instance(b, shared.id), instance(c, isolated.id)]);
  const received = [[], [], []];
  const channels = [];
  try {
    const owner = await subscribe(a.client, topic(topics[0]), received[0], channels);
    const peer = await subscribe(b.client, topic(topics[1]), received[1], channels);
    const other = await subscribe(c.client, topic(topics[2]), received[2], channels);
    expect([owner.status, peer.status, other.status]).toEqual(['SUBSCRIBED', 'SUBSCRIBED', 'SUBSCRIBED']);
    const denied = await subscribe(c.client, topic(topics[0]), [], channels);
    expect(denied.status).toBe('CHANNEL_ERROR');
    const peerDenied = await subscribe(b.client, topic(topics[0]), [], channels);
    expect(peerDenied.status).toBe('CHANNEL_ERROR');
    // An actual authenticated domain mutation must notify both legitimate
    // instances, never the unrelated household. A successful response alone
    // would not prove the WebSocket signal had been delivered.
    const result = await a.client.rpc('add_normalized_manual_shopping_item', {
      p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: { name: 'Fictional broadcast fixture' }
    });
    expect(result.error).toBeNull();
    await expect.poll(() => received[0].length, { timeout: 15000 }).toBeGreaterThan(0);
    await expect.poll(() => received[1].length, { timeout: 15000 }).toBeGreaterThan(0);
    expect(received[2]).toEqual([]);
    // Recent Realtime releases append a random message UUID, not domain data.
    for (const message of [...received[0], ...received[1]]) {
      expect(message.event).toBe('invalidate');
      const { id, ...payload } = message.payload ?? {};
      expect(payload).toEqual({});
      if (id !== undefined) expect(id).toMatch(/^[a-f0-9-]{36}$/i);
    }
    const outbound = await peer.channel.send({ type: 'broadcast', event: 'invalidate', payload: { fake: true } });
    expect(outbound).not.toBe('ok');
    expect(received[1].some(message => message.payload?.fake)).toBe(false);
  } finally {
    await Promise.all(channels.map(({ client, channel }) => client.removeChannel(channel)));
  }
});


test('browser joins its membership topic, refreshes peer changes and closes the gate when access cannot be confirmed', async ({ page, pairedHousehold: households }) => {
  const { a, b, shared } = households;
  const instanceId = await instance(a, shared.id);
  const joins = [];
  page.on('websocket', socket => {
    socket.on('framesent', frame => {
      // Do not retain or print protocol authentication fields.
      if (typeof frame.payload !== 'string') return;
      try {
        const decoded = JSON.parse(frame.payload);
        const [topicName, event, body] = Array.isArray(decoded) ? decoded.slice(2, 5) : [decoded.topic, decoded.event, decoded.payload];
        if (event === 'phx_join') joins.push({ topic: topicName, private: body?.config?.private === true });
      } catch { /* unrelated protocol frames */ }
    });
  });
  await signIn(page, a);
  // Hosted test projects retain the old rollout until expressly migrated.
  if (!isEphemeralCi(process.env)) {
    expect(joins.some(join => join.topic === 'realtime:items-' + shared.id)).toBe(true);
    return;
  }
  await expect.poll(() => joins.some(join => join.topic === 'realtime:' + topic(instanceId) && join.private)).toBe(true);
  expect(joins.some(join => join.topic === 'realtime:items-' + shared.id)).toBe(false);
  await nav(page, 'Einkaufsliste');
  const name = 'Fictional peer invalidation';
  const result = await b.client.rpc('add_normalized_manual_shopping_item', {
    p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: { name }
  });
  expect(result.error).toBeNull();
  const checkoff = page.getByRole('button', { name: name + ' abhaken', exact: true });
  await expect(checkoff).toBeVisible({ timeout: 10000 });
  // Simulate an RLS-filtered verification response to exercise the browser's
  // fail-closed access state. Actual retirement and rejoin are verified in
  // household_private_realtime.sql; no removal API exists yet.
  const endpoint = new URL('/rest/v1/household_members', v2ApiUrl()).href;
  const accessProbe = url => url.href.startsWith(endpoint) && url.searchParams.get('select')?.includes('membership_id');
  await page.route(accessProbe, route => route.fulfill({ json: [], headers: { 'access-control-allow-origin': '*' } }));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Haushaltszugriff nicht mehr bestätigt.', { exact: true })).toBeVisible({ timeout: 15000 });
  await expect(checkoff).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cloud-Daten erneut laden', exact: true })).toBeVisible();
  await page.unroute(accessProbe);
  await page.getByRole('button', { name: 'Cloud-Daten erneut laden', exact: true }).click();
  await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 25000 });
  // Reload can return to the same verified instance without applying a stale
  // payload or reusing a different membership's permissions.
  await nav(page, 'Einkaufsliste');
  await expect(checkoff).toBeVisible();
});


test('legacy pending actions are quarantined on browser restart while the current membership still syncs', async ({ page, ownerHousehold: households }) => {
  const { a, shared } = households;
  await signIn(page, a);
  if (!isEphemeralCi(process.env)) return; // the private client is disabled on hosted fixtures
  const operationId = randomUUID();
  const oldScope = createOutboxScope(v2ApiUrl(), a.id, shared.id);
  const oldName = 'Fictional prior membership action';
  const draft = createInventoryOutboxDraft(oldScope, { confirmed: false, workflow: 'add_normalized_manual_shopping_item', request: {
    p_household_id: shared.id, p_operation_id: operationId, p_payload: { name: oldName }
  } });
  const record = { ...draft, scopeKey: outboxScopeKey(oldScope), status: 'pending', attempts: 0,
    reconciliationAttempts: 0, revision: 0, updatedAt: draft.createdAt, nextAttemptAt: null, receipt: null, failure: null };
  await page.evaluate(record => new Promise((resolve, reject) => {
    const open = indexedDB.open('vorratsmanager-outbox', 1);
    open.onupgradeneeded = () => { open.transaction.abort(); };
    open.onerror = () => reject(new Error('Fixture outbox unavailable'));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('operations', 'readwrite');
      tx.objectStore('operations').add(record);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(new Error('Fixture operation not stored')); };
    };
  }), record);
  let staleDispatch = false;
  let unguardedDispatch = false;
  const currentInstance = await instance(a, shared.id);
  const currentRequest = [];
  page.on('request', request => {
    if (request.method() !== 'POST') return;
    if (request.url().endsWith('/rpc/add_normalized_manual_shopping_item')) unguardedDispatch = true;
    if (!matchesWorkflowRequest(request, 'add_normalized_manual_shopping_item')) return;
    const payload = request.postDataJSON();
    if (payload?.p_operation_id === operationId) staleDispatch = true;
    currentRequest.push(payload);
  });
  await page.reload();
  await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 25000 });
  await expect(page.getByText(/1 lokale Vorgänge aus einer früheren oder nicht identifizierten Mitgliedschaft/u)).toBeVisible();
  await expect(page.getByText(oldName, { exact: true })).toHaveCount(0);
  await nav(page, 'Einkaufsliste');
  const currentName = 'Fictional current membership';
  await page.getByRole('textbox', { name: 'Produkt hinzufügen', exact: true }).fill(currentName);
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await expect(page.getByRole('button', { name: currentName + ' abhaken', exact: true })).toBeVisible();
  expect(staleDispatch).toBe(false);
  expect(unguardedDispatch).toBe(false);
  expect(currentRequest).toHaveLength(1);
  expect(currentRequest[0]).toMatchObject({ p_membership_id: currentInstance, p_household_id: shared.id,
    p_workflow: 'add_normalized_manual_shopping_item', p_payload: { name: currentName } });
  await expect.poll(async () => {
    const result = await a.client.from('household_items').select('data').eq('household_id', shared.id).eq('kind','shopping');
    expect(result.error).toBeNull();
    expect(result.data.some(row => row.data.name === oldName)).toBe(false);
    return result.data.filter(row => row.data.name === currentName).length;
  }, { timeout: 15000 }).toBe(1);
  const stored = await page.evaluate(key => new Promise((resolve, reject) => {
    const open = indexedDB.open('vorratsmanager-outbox', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('operations', 'readonly');
      const request = tx.objectStore('operations').index('by_scope_and_operation').get(key);
      request.onsuccess = () => resolve(request.result?.status ?? null);
      tx.oncomplete = () => db.close();
    };
  }), [record.scopeKey, operationId]);
  expect(stored).toBe('pending');
});

test('membership-scoped RPC validates current member and receipt binding through the real API', async ({ households }) => {
  test.skip(!isEphemeralCi(process.env), 'Membership guard is not deployed to hosted environments');
  const { a, b, c, shared, isolated } = households;
  const [ownerId, peerId, outsideId] = await Promise.all([instance(a, shared.id), instance(b, shared.id), instance(c, isolated.id)]);
  const request = {
    p_household_id: shared.id, p_membership_id: peerId, p_operation_id: randomUUID(),
    p_workflow: 'add_normalized_manual_shopping_item', p_payload: { name: 'Fictional scoped action' }
  };
  const submit = (actor, args = request) => actor.client.rpc('run_membership_inventory_workflow', args);
  for (const [actor, args] of [[a, request], [c, request], [b, { ...request, p_membership_id: ownerId }], [b, { ...request, p_membership_id: outsideId }]]) {
    const rejected = await submit(actor, args);
    expect(rejected.error?.code).toBe('42501');
  }
  // The actual API sends two concurrent requests with the same operation ID.
  // One commits and the other returns its receipt, never another shopping row.
  const concurrent = await Promise.all([submit(b), submit(b)]);
  expect(concurrent.every(response => response.error === null)).toBe(true);
  expect(concurrent.map(response => response.data.replayed).sort()).toEqual([false, true]);
  const created = concurrent.find(response => response.data.replayed === false);
  const replayed = concurrent.find(response => response.data.replayed === true);
  expect(replayed.data).toEqual({ ...created.data, replayed: true });
  const deniedReceipt = await submit(a, { ...request, p_membership_id: ownerId });
  expect(deniedReceipt.error?.code).toBe('42501');
  const rows = await b.client.from('household_items').select('id').eq('household_id', shared.id).eq('id', created.data.shoppingId);
  expect(rows.error).toBeNull();
  expect(rows.data).toEqual([{ id: created.data.shoppingId }]);
});

test('browser preserves a scoped operation when the server rejects an outdated membership without legacy fallback', async ({ page, ownerHousehold: households }) => {
  test.skip(!isEphemeralCi(process.env), 'Membership guard is not deployed to hosted environments');
  const { a, shared } = households;
  const currentInstance = await instance(a, shared.id);
  const oldId = randomUUID();
  const workflow = 'add_normalized_manual_shopping_item';
  const endpoint = new URL('/rest/v1/rpc/run_membership_inventory_workflow', v2ApiUrl()).href;
  const name = 'Fictional stale instance submission';
  const seen = [];
  let legacy = false;
  await signIn(page, a);
  await nav(page, 'Einkaufsliste');
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/rpc/' + workflow)) legacy = true;
  });
  const inject = async route => {
    if (!matchesWorkflowRequest(route.request(), workflow)) return route.fallback();
    const request = route.request().postDataJSON();
    seen.push(request);
    // Model an already in-flight request whose captured instance is no longer
    // valid. The actual API (not a mocked rejection) decides authorization.
    return route.continue({ postData: { ...request, p_membership_id: oldId } });
  };
  await page.route(endpoint, inject);
  try {
    const rejected = page.waitForResponse(response => matchesWorkflowRequest(response.request(), workflow));
    await page.getByRole('textbox', { name: 'Produkt hinzufügen', exact: true }).fill(name);
    await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    expect(await (await rejected).json()).toMatchObject({ code: '42501' });
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0]).toMatchObject({ p_membership_id: currentInstance, p_household_id: shared.id, p_payload: { name } });
    // The local queue remains explicitly reviewable after denial.
    await expect(page.getByRole('region', { name: 'Synchronisierung' }).getByRole('alert')).toHaveText('Anmeldung erforderlich', { timeout: 15000 });
    expect(legacy).toBe(false);
    const rows = await a.client.from('household_items').select('data').eq('household_id', shared.id).eq('kind','shopping');
    expect(rows.error).toBeNull();
    expect(rows.data.some(row => row.data.name === name)).toBe(false);
  } finally { await page.unroute(endpoint, inject); }
});

test('typed membership settings RPCs reject every stale or foreign instance before business validation', async ({ households }) => {
  test.skip(!isEphemeralCi(process.env), 'Membership guard is not deployed to hosted environments');
  const { a, b, c, shared, isolated } = households;
  const [ownerId, peerId, outsideId] = await Promise.all([instance(a, shared.id), instance(b, shared.id), instance(c, isolated.id)]);
  const random = randomUUID();
  const base = {p_household_id:shared.id};
  const calls = [
    ['get_household_invitation',{}], ['get_household_membership',{}], ['get_restock_email_preference',{}],
    ['change_household_invitation',{p_expected_revision:random,p_enable:false}],
    ['transfer_household_ownership',{p_expected_revision:random,p_target_membership_id:peerId}],
    ['save_inventory_consumption_rule_checked',{p_stock_id:'synthetic-missing',p_expected_unit:'packages',p_expected_revision:null,p_rule:{}}],
    ['delete_inventory_consumption_rule',{p_stock_id:'synthetic-missing',p_expected_revision:random}],
    ['set_restock_email_preference',{p_enabled:false}],
    ['save_active_promotion',{p_id:random,p_expected_revision:0,p_data:{}}],
    ['save_household_food_budget',{p_expected_revision:0,p_settings:{}}]
  ];
  for (const [name,args] of calls) {
    for(const [actor,pin] of [[a,random],[a,peerId],[b,ownerId],[c,outsideId]]) {
      const result = await actor.client.rpc('membership_'+name,{...base,...args,p_membership_id:pin});
      expect(result.error?.code).toBe('42501');
    }
  }
  const invite=await a.client.rpc('membership_get_household_invitation',{...base,p_membership_id:ownerId});
  expect(invite.error).toBeNull();expect(invite.data.role).toBe('owner');
  const member=await b.client.rpc('membership_get_household_membership',{...base,p_membership_id:peerId});
  expect(member.error).toBeNull();expect(member.data.members.find(row=>row.self).id).toBe(peerId);
  // Current peer is authorized to read but still not to change owner settings.
  const ownerOnly=await b.client.rpc('membership_change_household_invitation',{...base,p_membership_id:peerId,p_expected_revision:invite.data.revision,p_enable:false});
  expect(ownerOnly.error?.code).toBe('42501');
  const pref=await a.client.rpc('membership_set_restock_email_preference',{...base,p_membership_id:ownerId,p_enabled:false});
  expect(pref.error).toBeNull();expect(pref.data.enabled).toBe(false);
  const after=await a.client.rpc('membership_get_household_invitation',{...base,p_membership_id:ownerId});
  expect(after.data).toEqual(invite.data);
});
