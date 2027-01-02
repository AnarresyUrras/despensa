import { revealCompleted } from '../shopping-disclosure.mjs';
import { randomUUID } from 'node:crypto';
import { expect, nav, signIn, test } from './fixture.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const select = (scope, name) => scope.getByRole('combobox', { name, exact: true });
const input = (scope, name) => scope.getByLabel(name, { exact: true });
const persisted = read => expect.poll(read, { timeout: 15000 });
const shoppingRow = (page, name) => page.locator('.shopping-row').filter({
  has: button(page, name+' abhaken').or(button(page, name+' abhaken aufheben'))
});

async function list({ a, shared }, kind) {
  const { data, error } = await a.client.from('household_items').select('id,data')
    .eq('household_id', shared.id).eq('kind', kind);
  expect(error, 'read synthetic '+kind).toBeNull();
  return data.map(row => ({ ...row.data, id: row.id }));
}

async function rpc({ a, shared }, mode, payload) {
  const { data, error } = await a.client.rpc(mode, {
    p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: payload
  });
  expect(error, mode).toBeNull();
  return data;
}

async function cabinet(households) {
  const location = (await list(households, 'location')).find(row => row.type === 'cabinet' && row.number === 1);
  expect(location).toBeTruthy();
  return location.id;
}

async function seedStock(households, locationId, name, closed, min = 0) {
  return rpc(households, 'create_normalized_manual_stock', {
    name, ean: '', locationId, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'cans', packSize: 400, packUnit: 'g', closed, opened: 0,
    openedRemaining: null, remainingEstimated: false, min, expiry: ''
  });
}

async function addManual(page, name) {
  await page.getByRole('textbox', { name: 'Produkt hinzufügen', exact: true }).fill(name);
  await button(page, 'Hinzufügen').click();
  await expect(button(page, name+' abhaken')).toBeEnabled();
}

test('hide and restore a real automatic suggestion across reloads without changing pantry stock', async ({ page, ownerHousehold: households }) => {
  const name = 'Fixture suggested corn';
  await seedStock(households, await cabinet(households), name, 1, 2);
  const initialStock = await list(households, 'stock');

  await signIn(page, households.a);
  await nav(page, 'Einkaufsliste');
  await addManual(page, 'Fixture stays visible');
  await button(page, name+' Aktionen').click();
  await button(page, name+' ausblenden').click();
  await expect(shoppingRow(page, name)).toHaveCount(0);
  await persisted(async () => (await list(households, 'shopping')).filter(row => row.dismissalFor))
    .toEqual([expect.objectContaining({ name, dismissalFor: expect.stringMatching(/^auto:/u) })]);

  await page.reload();
  await nav(page, 'Einkaufsliste');
  await expect(shoppingRow(page, name)).toHaveCount(0);
  await page.getByText('Ausgeblendete Produkte (1)', { exact: true }).click();
  await button(page, name+' wiederherstellen').click();
  await expect(shoppingRow(page, name)).toBeVisible();
  await persisted(async () => (await list(households, 'shopping')).filter(row => row.dismissalFor)).toEqual([]);
  expect(await list(households, 'stock')).toEqual(initialStock);
  await expect(button(page, 'Fixture stays visible abhaken')).toBeEnabled();
});

for (const existing of [true, false]) {
  const choiceName = existing ? 'links to existing stock' : 'creates a new product';
  test('a recipe shortage purchase '+choiceName+' and removes the covered item', async ({ page, ownerHousehold: households }) => {
    const name = existing ? 'Fixture beans for stew' : 'Fixture chickpeas for stew';
    const location = await cabinet(households);
    const stock = existing ? await seedStock(households, location, name, 1) : null;
    const mealId = randomUUID();
    await rpc(households, 'mutate_normalized_recipe', {
      id: mealId, expected: null, changes: { name: 'Fixture purchase recipe', ingredients: [],
        recipeServings: 4, recipeSteps: ['Cook the fixture ingredient.'],
        recipeIngredients: [{ name, qty: existing ? 1000 : 800, unit: 'g',
          ...(stock ? { productId: stock.productId, stockId: stock.stockId } : {}) }] }
    });
    await rpc(households, 'set_normalized_cooking_slot', { slot: 1, mealId, expected: null });

    await signIn(page, households.a);
    const slot = page.getByRole('article', { name: 'Kochen 1', exact: true });
    await button(slot, 'Zutaten und Vorrat').click();
    await button(slot, 'Zur Einkaufsliste (1)').click();
    await persisted(async () => (await list(households, 'shopping')).find(row => row.name === name))
      .toMatchObject({ qty: existing ? 600 : 800, unit: 'g' });
    await nav(page, 'Einkaufsliste');
    await button(shoppingRow(page, name), 'Kauf erfassen').click();
    const review = page.getByRole('form', { name: 'Manuellen Einkauf erfassen' });
    if (existing) {
      await select(review, 'Produkt im Vorrat').selectOption(stock.stockId);
    } else {
      await select(review, 'Produkt im Vorrat').selectOption({ label: 'Neues Produkt' });
      await select(review, 'Lagerort').selectOption(location);
      await select(review, 'Bestandseinheit').selectOption('Dosen');
      await input(review, 'Füllmenge je Einheit').fill('400');
      await select(review, 'Füllmengeneinheit').selectOption('g');
    }
    await input(review, 'Gekaufte Einheiten (Dosen)').fill('2');
    await button(review, 'Einkauf bestätigen').click();
    await expect(review).toHaveCount(0);
    await persisted(async () => (await list(households, 'shopping')).filter(row => row.name === name)).toEqual([]);
    const products = (await list(households, 'product')).filter(row => row.name === name);
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({ stockUnit: 'cans', packSize: 400, packUnit: 'g' });
    if (existing) expect(products[0].id).toBe(stock.productId);
    expect((await list(households, 'stock')).filter(row => row.productId === products[0].id))
      .toEqual([expect.objectContaining({ locationId: location, closed: existing ? 3 : 2 })]);
    expect(await list(households, 'purchase')).toEqual([]);
    await page.reload();
    await nav(page, 'Einkaufsliste');
    await expect(shoppingRow(page, name)).toHaveCount(0);
  });
}

test('mixed cleanup leaves a checked restock untouched and two confirmations fulfill it without an expense', async ({ page, ownerHousehold: households }) => {
  const name = 'Fixture weekly lentils';
  const locationId = await cabinet(households);
  const { stockId } = await seedStock(households, locationId, name, 3);
  const { a, shared } = households;
  const asOf = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const saved = await a.client.rpc('save_inventory_consumption_rule_checked', {
    p_household_id: shared.id, p_stock_id: stockId, p_expected_unit: 'cans', p_expected_revision: null,
    p_rule: { startDate: asOf, quantity: 2, interval: 1, intervalUnit: 'day',
      minimumStock: 7, enabled: true, notificationsEnabled: true }
  });
  expect(saved.error).toBeNull();
  const restockEntries = async () => (await list(households, 'shopping'))
    .filter(row => row.id.startsWith('restock:'));
  const closed = async () => (await list(households, 'stock')).find(row => row.id === stockId).closed;

  await signIn(page, a);
  // Book a real unrelated expense first; clearing shopping history must keep it.
  await nav(page, 'Ausgaben');
  await button(page, 'Einkauf erfassen').click();
  await input(page, 'Beschreibung').fill('Fixture earlier receipt');
  await input(page, 'Betrag (€)').fill('3.12');
  await button(page, 'Einkauf speichern').click();
  await persisted(async () => (await list(households, 'purchase')).map(row => row.totalCents)).toEqual([312]);
  const purchasesBefore = await list(households, 'purchase');
  await nav(page, 'Vorrat');
  const cupboard = button(page, 'Lagerort Schrank 1');
  if (await cupboard.getAttribute('aria-expanded') === 'false') await cupboard.click();
  const stockCard = page.locator('.inventory-product').filter({ has: page.getByText(name, { exact: true }) });
  await button(stockCard, 'Automatischer Verbrauch: '+name).click();
  await button(stockCard, 'Auf die Einkaufsliste').click();
  await nav(page, 'Einkaufsliste');
  await button(page, name+' abhaken').click();
  await revealCompleted(page);
  await expect(button(page, name+' abhaken aufheben')).toBeEnabled();
  await addManual(page, 'Fixture completed manual');
  await addManual(page, 'Fixture pending manual');
  await button(page, 'Fixture completed manual abhaken').click();
  await expect(button(page, 'Fixture completed manual abhaken aufheben')).toBeEnabled();
  const protectedBefore = (await list(households, 'shopping')).filter(row => row.name === name || row.checkedFor);
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Erledigtes aufräumen (1)').click();
  await expect(shoppingRow(page, 'Fixture completed manual')).toHaveCount(0);
  await expect(button(page, 'Fixture pending manual abhaken')).toBeEnabled();
  await expect(button(page, name+' abhaken aufheben')).toBeEnabled();
  expect((await list(households, 'shopping')).filter(row => row.name === name || row.checkedFor)).toEqual(protectedBefore);
  expect(await closed()).toBe(3);
  expect(await list(households, 'purchase')).toEqual(purchasesBefore);

  // The checked bit is presentation-only; the physical purchase moves stock.
  await button(page, name+' abhaken aufheben').click();
  for (const [index, count] of [4, 5].entries()) {
    await button(shoppingRow(page, name), 'Kauf erfassen').click();
    const review = page.getByRole('form', { name: 'Manuellen Einkauf erfassen' });
    await input(review, 'Gekaufte Einheiten (Dosen)').fill('1');
    await button(review, 'Einkauf bestätigen').click();
    await expect(review).toHaveCount(0);
    await persisted(closed).toBe(count);
    if (index === 0) expect(await restockEntries()).toEqual([expect.objectContaining({ qty: 1, stockId })]);
  }
  expect(await restockEntries()).toEqual([]);
  expect(await list(households, 'purchase')).toEqual(purchasesBefore);
  await page.reload();
  await nav(page, 'Einkaufsliste');
  await expect(shoppingRow(page, name)).toHaveCount(0);
  await expect(button(page, 'Fixture pending manual abhaken')).toBeEnabled();
});
