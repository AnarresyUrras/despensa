import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const rpc = async (client, hid, action, payload, operation = randomUUID()) => {
  const { data, error } = await client.rpc(action, { p_household_id: hid, p_operation_id: operation, p_payload: payload });
  expect(error, action).toBeNull();
  return data;
};
const rows = async (client, hid, kind) => {
  const { data, error } = await client.from('household_items').select('id,data').eq('household_id', hid).eq('kind', kind).order('id');
  expect(error).toBeNull();
  return data.map(row => row.data);
};

test('recommendations react to real peer stock changes, confirm one physical shortage and preserve recipe and stock', async ({ page, browser, households }, testInfo) => {
  const { a, b, c, shared } = households, hid = shared.id;
  const name = 'Fixture recommendation rice', recipeName = 'Fixture recommendation risotto';
  const locationOp = randomUUID();
  await rpc(a.client, hid, 'manage_normalized_pantry_location', { mode: 'create', name: 'Fixture recommendation shelf' }, locationOp);
  const stock = await rpc(a.client, hid, 'create_normalized_manual_stock', {
    name, ean: '', locationId: 'loc-' + locationOp, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 500, packUnit: 'g', closed: 2, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
  });
  const mealId = randomUUID();
  await rpc(a.client, hid, 'mutate_normalized_recipe', { id: mealId, expected: null, changes: { name: recipeName,
    ingredients: [], recipeServings: 2, recipeSteps: ['Cook the fixture rice.'],
    recipeIngredients: [{ name, qty: 250, unit: 'g', productId: stock.productId, stockId: stock.stockId },
      { name, qty: 250, unit: 'g', productId: stock.productId, stockId: stock.stockId }]
  } }, mealId);
  const recipeBefore = await rows(a.client, hid, 'meal');
  const purchaseBefore = await rows(a.client, hid, 'purchase');
  const openRecommendation = async () => {
    await nav(page, 'Rezepte');
    await button(page, 'Was kann ich kochen?').click();
    await page.getByLabel('Gewünschte Portionen').fill('4');
    await page.getByRole('button', { name: new RegExp(recipeName) }).click();
  };
  await signIn(page, a);
  await openRecommendation();
  const recommendation = page.getByRole('region', { name: 'Vorratsempfehlung' });
  await expect(recommendation.getByText('Alle Mengen verfügbar')).toBeVisible();
  const navigations = [];
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin, locale: 'de-DE' });
  try {
    const peer = await peerContext.newPage();
    await signIn(peer, b);
    await nav(peer, 'Vorrat');
    const shelf = button(peer, 'Lagerort Fixture recommendation shelf');
    await expect(shelf).toBeVisible();
    if (await shelf.getAttribute('aria-expanded') === 'false') await shelf.click();
    await button(peer, 'Geschlossene Packung verbrauchen: ' + name).click();
    await expect(recommendation.getByText('Fehlt: 500 g')).toBeVisible({ timeout: 15_000 });
    expect(navigations).toEqual([]);
    const stockBefore = await rows(a.client, hid, 'stock');
    expect(stockBefore).toEqual([expect.objectContaining({ closed: 1 })]);
    await nav(peer, 'Einkaufsliste');
    const peerNavigations = [];
    peer.on('framenavigated', frame => { if (frame === peer.mainFrame()) peerNavigations.push(frame.url()); });
    const shoppingRow = peer.locator('.shopping-row').filter({ has: button(peer, name + ' abhaken') });
    await expect(shoppingRow).toHaveCount(0);

    page.once('dialog', dialog => dialog.dismiss());
    await button(recommendation, 'Fehlmengen übernehmen').click();
    expect(await rows(a.client, hid, 'shopping')).toEqual([]);
    page.once('dialog', dialog => dialog.accept());
    await button(recommendation, 'Fehlmengen übernehmen').click();
    await expect.poll(() => rows(a.client, hid, 'shopping')).toEqual([
      expect.objectContaining({ name, qty: 500, unit: 'g', done: false })
    ]);
    // Physical recipe shortages are protected from the ordinary manual
    // checkbox: the existing reviewed purchase flow is the actionable control.
    // Require an exact quantity and the available purchase action on the peer,
    // with no navigation/reload after the owner's write.
    await expect(shoppingRow).toHaveCount(1, { timeout: 15_000 });
    await expect(shoppingRow.getByText('500 g ' + name, { exact: true })).toBeVisible();
    await expect(shoppingRow.getByText('Aus Rezept hinzugefügt', { exact: true })).toBeVisible();
    await expect(button(shoppingRow, name + ' abhaken')).toBeDisabled();
    await expect(button(shoppingRow, 'Kauf erfassen')).toBeEnabled({ timeout: 15_000 });
    expect(peerNavigations).toEqual([]);

    // A compatible pack may cover the recorded 500 g, but a review is not a
    // purchase until confirmed. Cancel it and retain the same one shared row.
    await button(shoppingRow, 'Kauf erfassen').click();
    const purchaseReview = peer.getByRole('form', { name: 'Manuellen Einkauf erfassen' });
    await purchaseReview.getByRole('combobox', { name: 'Produkt im Vorrat', exact: true }).selectOption(stock.stockId);
    await purchaseReview.getByLabel('Gekaufte Einheiten (Packungen)', { exact: true }).fill('1');
    await expect(purchaseReview.getByText('Der Listeneintrag wird entfernt.', { exact: true })).toBeVisible();
    await expect(button(purchaseReview, 'Einkauf bestätigen')).toBeEnabled();
    await button(purchaseReview, 'Abbrechen').click();
    await expect(purchaseReview).toHaveCount(0);
    await expect(shoppingRow.getByText('500 g ' + name, { exact: true })).toBeVisible();
    await peer.reload();
    await nav(peer, 'Einkaufsliste');
    await expect(shoppingRow).toHaveCount(1);
    await expect(shoppingRow.getByText('500 g ' + name, { exact: true })).toBeVisible();
    await expect(button(shoppingRow, 'Kauf erfassen')).toBeEnabled();
    await expect(button(recommendation, 'Fehlmengen übernehmen')).toHaveCount(0);
    expect(await rows(c.client, hid, 'shopping')).toEqual([]);
    expect(await rows(c.client, hid, 'meal')).toEqual([]);
    expect(await rows(a.client, hid, 'stock')).toEqual(stockBefore);
    expect(await rows(a.client, hid, 'meal')).toEqual(recipeBefore);
    expect(await rows(a.client, hid, 'purchase')).toEqual(purchaseBefore);

    // Reopening retains one shared shopping row; the normal planning action
    // writes a cooking slot only, and the scaled preview is not a stock mutation.
    await page.reload();
    await openRecommendation();
    await expect(button(recommendation, 'Fehlmengen übernehmen')).toHaveCount(0);
    await button(page, 'Einplanen').click();
    await button(page, 'Kochsitzung 1 – frei').click();
    await expect.poll(() => rows(a.client, hid, 'cook')).toEqual([expect.objectContaining({ mealId, slot: 1 })]);
    expect(await rows(a.client, hid, 'stock')).toEqual(stockBefore);
    expect(await rows(a.client, hid, 'shopping')).toHaveLength(1);
    expect(await rows(a.client, hid, 'meal')).toEqual(recipeBefore);
    if (testInfo.project.name.includes('mobile')) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  } finally { await peerContext.close(); }
});
