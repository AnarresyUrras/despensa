import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';
import { workflowEndpoint, matchesWorkflowRequest } from './workflow-request.mjs';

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
  const workflow = 'edit_normalized_stock';
  const endpoint = workflowEndpoint(workflow);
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
    await button(page, 'Produkt hinzufügen').click();
    const creation = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
    await creation.getByLabel('Produkt', { exact: true }).fill(name);
    await creation.getByRole('combobox', { name: 'Lagerort', exact: true }).selectOption(cabinet.id);
    await creation.getByLabel('Geschlossene Packungen', { exact: true }).fill('2');
    await creation.getByRole('button', { name: /^(Neues Produkt im Bestand speichern|Im Bestand speichern)$/u }).click();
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
      if (!matchesWorkflowRequest(route.request(), workflow) || staleRequest) return route.fallback();
      staleRequest = route.request().postDataJSON();
      await held;
      return route.fallback();
    });
    await mine.fill('9');
    await button(opener, 'Speichern').click();
    await expect.poll(() => Boolean(staleRequest), { timeout: 15000 }).toBe(true);
    expect(staleRequest.p_payload.expected.closed).toBe(2);

    await theirs.fill('4');
    const response = peer.waitForResponse(reply => matchesWorkflowRequest(reply.request(), workflow));
    await button(peerEditor, 'Speichern').click();
    expect((await response).ok()).toBe(true);
    await expect(theirs).toHaveCount(0);

    const rejected = page.waitForResponse(reply => matchesWorkflowRequest(reply.request(), workflow) && reply.request().postDataJSON().p_operation_id === staleRequest.p_operation_id);
    release();
    expect(await (await rejected).json()).toMatchObject({ code: 'PT409' });
    const outbox = page.getByRole('region', { name: 'Synchronisierung', exact: true });
    await expect(outbox.getByText('Synchronisierungskonflikt', { exact: true })).toBeVisible();
    await outbox.getByText('Lokale Vorgänge prüfen', { exact: true }).click();
    await expect(outbox.getByText(/1\. Bestand bearbeiten/u)).toBeVisible();
    await expect(outbox.getByText('Technische Vorgangsdaten', { exact: true })).toBeVisible();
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

async function readItem({ a, shared }, kind, id) {
  const { data, error } = await a.client.from('household_items').select('data').eq('household_id', shared.id)
    .eq('kind', kind).eq('id', id).maybeSingle();
  expect(error).toBeNull();
  return data?.data ?? null;
}

async function rpc({ a, shared }, action, payload, operationId = randomUUID()) {
  const result = await a.client.rpc(action, { p_household_id: shared.id, p_operation_id: operationId, p_payload: payload });
  expect(result.error).toBeNull();
  return result.data;
}

test('a concurrent recipe edit conflicts rather than replacing peer metadata, and planned recipes remain protected', async ({ page, browser, contextOptions, pairedHousehold: households }) => {
  test.setTimeout(120000);
  const { a, b } = households;
  const id = randomUUID(), original = 'Fixture shared recipe';
  await rpc(households, 'mutate_normalized_recipe', { id, expected: null, changes: {
    name: original, ingredients: [], recipeServings: 2, recipeSteps: ['Mix.']
  } }, id);
  await rpc(households, 'set_normalized_cooking_slot', { slot: 1, mealId: id, expected: null });
  const workflow = 'mutate_normalized_recipe';
  const endpoint = workflowEndpoint(workflow);
  const peerContext = await browser.newContext({ ...contextOptions, baseURL: test.info().project.use.baseURL });
  let release;
  const held = new Promise(resolve => { release = resolve; });
  try {
    async function open(p, actor) {
      await signIn(p, actor);
      await nav(p, 'Rezepte');
      await p.locator('.recipe-library-row').filter({ hasText: original }).click();
      await p.getByText('Weitere Aktionen', { exact: true }).click();
      await expect(button(p, 'Rezept löschen')).toBeDisabled();
      await button(p, 'Rezept bearbeiten').click();
    }
    await open(page, a);
    const peer = await peerContext.newPage();
    await open(peer, b);
    let stale;
    await page.route(endpoint, async route => {
      if (!matchesWorkflowRequest(route.request(), workflow) || stale) return route.fallback();
      stale = route.request().postDataJSON();
      await held;
      return route.fallback();
    });
    await page.getByLabel('Name des Rezepts', { exact: true }).fill('Fixture stale recipe');
    await button(page, 'Speichern').click();
    await expect.poll(() => Boolean(stale), { timeout: 15000 }).toBe(true);
    expect(stale.p_payload.expected.name).toBe(original);
    await peer.getByLabel('Name des Rezepts', { exact: true }).fill('Fixture winning recipe');
    const peerResponse = peer.waitForResponse(r => matchesWorkflowRequest(r.request(), workflow));
    await button(peer, 'Speichern').click();
    expect((await peerResponse).ok()).toBe(true);
    await expect.poll(() => readItem(households, 'meal', id)).toMatchObject({ name: 'Fixture winning recipe' });
    const rejected = page.waitForResponse(r => matchesWorkflowRequest(r.request(), workflow) &&
      r.request().postDataJSON().p_operation_id === stale.p_operation_id);
    release();
    expect(await (await rejected).json()).toMatchObject({ code: 'PT409' });
    const outbox = page.getByRole('region', { name: 'Synchronisierung', exact: true });
    await expect(outbox.getByText('Synchronisierungskonflikt', { exact: true })).toBeVisible();
    await expect(outbox.getByText(/Das Rezept auf dem Server hat sich seit dem Öffnen geändert/u)).toBeVisible();
    await expect(button(outbox, 'Lokale Rezeptänderungen kopieren')).toBeVisible();
    await outbox.getByText('Lokale Rezeptänderungen ansehen', { exact: true }).click();
    await expect(outbox.locator('pre')).toContainText('Fixture stale recipe');
    await expect(outbox.getByRole('button', { name: 'Jetzt synchronisieren', exact: true })).toHaveCount(0);
    page.once('dialog', dialog => dialog.accept());
    await button(outbox, 'Diese lokale Rezeptänderung verwerfen').click();
    await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Name des Rezepts', { exact: true })).toHaveValue('Fixture stale recipe');
    const reopen = button(page, 'Aktuellen Rezeptstand öffnen');
    await expect(reopen).toBeVisible();
    page.once('dialog', dialog => dialog.accept());
    await reopen.click();
    await expect(page.getByLabel('Name des Rezepts', { exact: true })).toHaveValue('Fixture winning recipe');
    expect(await readItem(households, 'meal', id)).toMatchObject({ name: 'Fixture winning recipe' });
    await page.reload();
    await nav(page, 'Rezepte');
    await page.locator('.recipe-library-row').filter({ hasText: 'Fixture winning recipe' }).click();
    await expect(page.getByRole('heading', { name: 'Fixture winning recipe', exact: true })).toBeVisible();
    await page.getByText('Weitere Aktionen', { exact: true }).click();
    await expect(button(page, 'Rezept löschen')).toBeDisabled();
    expect(await readItem(households, 'cook', 'cook:1')).toMatchObject({ mealId: id });
  } finally {
    release();
    await page.unroute(endpoint);
    await peerContext.close();
  }
});

test('consumption rules are created, edited across accounts, paused and removed without changing stock', async ({ page, browser, contextOptions, pairedHousehold: households }) => {
  test.setTimeout(120000);
  const { a, b, shared } = households;
  const name = 'Fixture consumption stock';
  const locations = await a.client.from('household_items').select('id,data').eq('household_id', shared.id).eq('kind', 'location');
  expect(locations.error).toBeNull();
  const cabinet = locations.data.find(row => row.data.type === 'cabinet' && row.data.number === 1);
  const stock = await rpc(households, 'create_normalized_manual_stock', {
    name, ean: '', locationId: cabinet.id, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 400, packUnit: 'g', closed: 10, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
  });
  const stockBefore = await readItem(households, 'stock', stock.stockId);
  const rule = async () => {
    const { data, error } = await a.client.from('inventory_consumption_rules').select('quantity,enabled,minimum_stock,revision')
      .eq('household_id', shared.id).eq('stock_id', stock.stockId).maybeSingle();
    expect(error).toBeNull();
    return data;
  };
  const editorForm = async p => {
    await nav(p, 'Vorrat');
    const region = await editor(p, name);
    const form = region.getByRole('form', { name: 'Automatischer Verbrauch: ' + name });
    await expect(form.getByLabel('Verbrauchsregel hinzufügen', { exact: true })).toBeEnabled();
    return form;
  };
  await signIn(page, a);
  const form = await editorForm(page);
  const add = form.getByLabel('Verbrauchsregel hinzufügen', { exact: true });
  const amount = form.getByLabel(/^Verbrauchsmenge/);
  const threshold = form.getByLabel(/^Nachkaufgrenze/);
  const save = button(form, 'Verbrauchsregel speichern');
  await add.check();
  await amount.fill('2');
  await threshold.fill('4');
  await save.click();
  await expect.poll(rule).toMatchObject({ quantity: 2, enabled: true, minimum_stock: 4 });
  await expect(amount).toHaveValue('2');
  await expect(add).toBeEnabled();
  await amount.fill('3');
  const peerContext = await browser.newContext({ ...contextOptions, baseURL: test.info().project.use.baseURL });
  try {
    const peer = await peerContext.newPage();
    await signIn(peer, b);
    const peerForm = await editorForm(peer);
    await expect(peerForm.getByLabel(/^Verbrauchsmenge/)).toHaveValue('2');
    await peerForm.getByLabel(/^Verbrauchsmenge/).fill('5');
    await button(peerForm, 'Verbrauchsregel speichern').click();
    await expect.poll(rule).toMatchObject({ quantity: 5, enabled: true });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(form.getByRole('alert')).toContainText('auf einem anderen Gerät geändert', { timeout: 35000 });
    await expect(amount).toHaveValue('3');
    await expect(save).toBeDisabled();
    await button(form, 'Neu laden').click();
    await expect(amount).toHaveValue('5');
    await expect(add).toBeEnabled();
    await form.getByLabel('Verbrauch aktiv', { exact: true }).uncheck();
    await save.click();
    await expect.poll(rule).toMatchObject({ quantity: 5, enabled: false });
    await expect(add).toBeEnabled();
    await add.uncheck();
    await expect(form.getByText(/Verbrauchsregel wird beim Speichern gelöscht/)).toBeVisible();
    await save.click();
    await expect.poll(rule).toBeNull();
    expect(await readItem(households, 'stock', stock.stockId)).toEqual(stockBefore);
    await peer.reload();
    await nav(peer, 'Vorrat');
    const region = await editor(peer, name);
    await expect(region.getByRole('form', { name: 'Automatischer Verbrauch: ' + name })
      .getByLabel('Verbrauchsregel hinzufügen', { exact: true })).not.toBeChecked();
  } finally {
    await peerContext.close();
  }
});
