import { test, expect, signIn, nav } from './fixture.mjs';
import { V2_TEST_SUPABASE_URL } from './environment.mjs';

const workflow = 'add_normalized_manual_shopping_item';
const itemName = 'Fictional reconnect oats';
const endpoint = new URL('/rest/v1/rpc/' + workflow, V2_TEST_SUPABASE_URL).href;

test('a committed shopping write with a lost reply is replayed exactly once after reconnect', async ({ page, browser, context, contextOptions, pairedHousehold: households }) => {
  const { a, b, shared } = households;
  const peerContext = await browser.newContext({ ...contextOptions, baseURL: test.info().project.use.baseURL });
  const requests = [];
  let committed;
  let interceptionFailed = false;
  const add = page.getByRole('textbox', { name: 'Produkt hinzufügen', exact: true });
  const findItem = browserPage => browserPage.getByRole('button', { name: itemName + ' abhaken', exact: true });

  try {
    await signIn(page, a);
    await nav(page, 'Einkaufsliste');
    const peer = await peerContext.newPage();
    await signIn(peer, b);
    await nav(peer, 'Einkaufsliste');
    await expect(findItem(peer)).toHaveCount(0);

    await page.route(endpoint, async route => {
      const request = route.request();
      if (request.method() !== 'POST') return route.fallback();
      const payload = request.postDataJSON();
      requests.push(payload?.p_operation_id);
      if (requests.length !== 1) return route.fallback();

      try {
        // Forward the actual browser RPC to the real, isolated Supabase
        // project. Confirm the commit only in the test runner, then sever
        // the connection without ever delivering its response to the app.
        const headers = await request.allHeaders();
        for (const header of ['host', 'content-length', 'origin', 'connection', 'accept-encoding']) delete headers[header];
        const firstReply = await fetch(endpoint, { method: 'POST', headers, body: request.postDataBuffer(),
          redirect: 'error', signal: AbortSignal.timeout(15000) });
        const receipt = firstReply.ok ? await firstReply.json() : null;
        if (receipt?.action === workflow && receipt.replayed === false &&
            payload?.p_household_id === shared.id && payload?.p_payload?.name === itemName) {
          committed = { id: receipt.shoppingId, operationId: payload.p_operation_id };
          await context.setOffline(true);
        } else {
          interceptionFailed = true;
        }
      } catch {
        interceptionFailed = true;
      } finally {
        // Chromium can already have discarded the route when it goes offline.
        await route.abort('internetdisconnected').catch(() => undefined);
      }
    });

    await add.fill(itemName);
    await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await expect.poll(() => interceptionFailed || Boolean(committed), { timeout: 15000 }).toBe(true);
    expect(interceptionFailed, 'first write must commit against isolated Supabase before disconnect').toBe(false);
    expect(committed.operationId).toMatch(/^[a-f\d-]{36}$/u);
    expect(committed.id).toBe('manual-shopping:' + committed.operationId);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await expect(add).toBeDisabled();
    await expect(page.locator('[data-sync-state]')).toHaveAttribute('data-sync-state', 'offline');
    await expect(page.locator('[data-sync-state]')).not.toHaveText('Synchronisiert');
    expect(requests).toEqual([committed.operationId]);

    const replayResponse = page.waitForResponse(response => response.url() === endpoint &&
      response.request().method() === 'POST' && response.request().postDataJSON()?.p_operation_id === committed.operationId,
    { timeout: 30000 });
    await context.setOffline(false);
    const replay = await replayResponse;
    expect(replay.ok()).toBe(true);
    expect(await replay.json()).toMatchObject({
      action: workflow, replayed: true, shoppingId: committed.id
    });
    expect(requests).toEqual([committed.operationId, committed.operationId]);

    await expect(page.locator('[data-sync-state]')).toHaveAttribute('data-sync-state', 'success');
    await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible();
    await expect(findItem(page)).toHaveCount(1);
    // The peer is never reloaded by the test. Its update comes from the app's
    // normal realtime/fallback sync, not from a fixture mutation.
    await expect(findItem(peer)).toHaveCount(1);
    await page.reload();
    await nav(page, 'Einkaufsliste');
    await expect(findItem(page)).toHaveCount(1);
    await expect(findItem(peer)).toHaveCount(1);
    expect(requests).toHaveLength(2);
  } finally {
    await page.unroute(endpoint);
    await context.setOffline(false);
    await peerContext.close();
  }
});
