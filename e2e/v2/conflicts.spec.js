import { test, expect, signIn, nav } from './fixture.mjs';
import { V2_TEST_SUPABASE_URL } from './environment.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function editor(page, name) {
  const cabinet = button(page, 'Lagerort Schrank 1');
  await expect(cabinet).toBeVisible();
  if (await cabinet.getAttribute('aria-expanded') === 'false') await cabinet.click();
  const region = page.getByRole('region', { name: 'Schrank 1', exact: true });
  const edit = button(region, name + ' bearbeiten');
  if (!await edit.isVisible()) await button(region, name + ' Aktionen').click();
  await edit.click();
  return region;
}

test('two browser stock editors cannot overwrite a confirmed peer edit with a stale outbox write', async ({ page, browser, contextOptions, pairedHousehold: households }) => {
  const { a, b, shared } = households;
  const endpoint = new URL('/rest/v1/rpc/edit_normalized_stock', V2_TEST_SUPABASE_URL).href;
  const name = 'Fixture concurrent stock';
  const peerContext = await browser.newContext({ ...contextOptions, baseURL: test.info().project.use.baseURL });
  let release;
  const held = new Promise(resolve => { release = resolve; });

  try {
    await signIn(page, a);
    await nav(page, 'Vorrat');
    const locations = await a.client.from('household_items').select('id,data')
      .eq('household_id', shared.id).eq('kind', 'location');
    expect(locations.error).toBeNull();
    const cabinet = locations.data.find(row => row.data.type === 'cabinet' && row.data.number === 1);
    expect(cabinet).toBeDefined();
    await button(page, 'Manuell hinzufügen').click();
    const creation = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
    await creation.getByLabel('Produkt', { exact: true }).fill(name);
    await creation.getByRole('combobox', { name: 'Lagerort', exact: true }).selectOption(cabinet.id);
    await creation.getByLabel('Geschlossene Packungen', { exact: true }).fill('2');
    await button(creation, 'Im Bestand speichern').click();
    const opener = await editor(page, name);

    const peer = await peerContext.newPage();
    await signIn(peer, b);
    await nav(peer, 'Vorrat');
    const peerEditor = await editor(peer, name);
    const mine = opener.getByLabel('Geschlossene Packungen', { exact: true });
    const theirs = peerEditor.getByLabel('Geschlossene Packungen', { exact: true });
    await expect(mine).toHaveValue('2');
    await expect(theirs).toHaveValue('2');

    let staleRequest;
    await page.route(endpoint, async route => {
      if (route.request().method() !== 'POST' || staleRequest) return route.fallback();
      staleRequest = route.request().postDataJSON();
      await held;
      return route.fallback();
    });
    await mine.fill('9');
    await button(opener, 'Speichern').click();
    await expect.poll(() => Boolean(staleRequest), { timeout: 15000 }).toBe(true);
    expect(staleRequest.p_payload.expected.closed).toBe(2);

    await theirs.fill('4');
    const response = peer.waitForResponse(reply => reply.url() === endpoint && reply.request().method() === 'POST');
    await button(peerEditor, 'Speichern').click();
    expect((await response).ok()).toBe(true);
    await expect(theirs).toHaveCount(0);

    const rejected = page.waitForResponse(reply => reply.url() === endpoint &&
      reply.request().method() === 'POST' && reply.request().postDataJSON().p_operation_id === staleRequest.p_operation_id);
    release();
    expect(await (await rejected).json()).toMatchObject({ code: 'PT409' });
    const outbox = page.getByRole('region', { name: 'Synchronisierung', exact: true });
    await expect(outbox.getByText('Synchronisierungskonflikt', { exact: true })).toBeVisible();
    await outbox.getByText('Lokale Vorgänge prüfen', { exact: true }).click();
    await expect(outbox.getByText(/1\. edit_normalized_stock/u)).toBeVisible();
    page.once('dialog', dialog => dialog.accept());
    await button(outbox, 'Konflikt und ausstehende Eingaben verwerfen').click();
    await expect(outbox).toHaveCount(0);
    await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible();
    await page.reload();
    await nav(page, 'Vorrat');
    const confirmedEditor = await editor(page, name);
    await expect(confirmedEditor.getByLabel('Geschlossene Packungen', { exact: true })).toHaveValue('4');
  } finally {
    release();
    await page.unroute(endpoint);
    await peerContext.close();
  }
});
