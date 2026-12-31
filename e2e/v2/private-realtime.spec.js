import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';
import { isEphemeralCi, v2ApiUrl } from './environment.mjs';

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
