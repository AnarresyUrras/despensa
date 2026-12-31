import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';
import { workflowEndpoint, matchesWorkflowRequest } from './workflow-request.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const label = (scope, name) => scope.getByLabel(name, { exact: true });
const select = (scope, name) => scope.getByRole('combobox', { name, exact: true });
const waitFor = read => expect.poll(read, { timeout: 15000 });
function checked(result) {
  if (result.error) throw result.error;
  return result.data;
}

async function items({ a, shared }, kind) {
  return checked(await a.client.from('household_items').select('id,data')
    .eq('household_id', shared.id).eq('kind', kind).order('id')).map(row => row.data);
}

async function seedStock(households, name, closed = 3, opened = 0) {
  const { a, shared } = households;
  const location = (await items(households, 'location')).find(row => row.type === 'cabinet');
  expect(location).toBeTruthy();
  const result = checked(await a.client.rpc('create_normalized_manual_stock', {
    p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: {
      name, ean: '', locationId: location.id, freezerLayoutId: null, freezerBoxId: null,
      stockUnit: 'packages', packSize: 400, packUnit: 'g', closed, opened,
      openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
    }
  }));
  const stock = (await items(households, 'stock')).find(row => row.id === result.stockId);
  expect(stock).toBeTruthy();
  return stock;
}

const formWithSave = (scope, page) => scope.locator('form').filter({ has: button(page, 'Einkauf speichern') });
const count = async (households, id) => (await items(households, 'stock')).find(stock => stock.id === id)?.closed;

async function receiptPhoto(page) {
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 1200;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000';
    context.font = 'bold 62px monospace';
    for (const [index, line] of [
      'REWE', '16.03.2026  12:34', 'HAFERFLOCKEN    3,49', 'REIS            2,51',
      'BROT            2,00', 'RABATT         -0,50', 'SUMME EUR       7,50', 'BAR EUR         7,50'
    ].entries()) context.fillText(line, 88, 125 + 135 * index);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return { name: 'fictional-mixed-receipt.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') };
}

test('offers purchase review is cancellable and commits one expense and one package when confirmed', async ({ page, ownerHousehold: households }) => {
  const name = 'E2E Angebotskauf';
  const existing = await seedStock(households, name);
  const product = (await items(households, 'product')).find(row => row.id === existing.productId);
  expect(product).toBeTruthy();
  // Price entry has its own browser scenario. Seed a reviewed shop price so
  // this one tests the cancel and purchase branches, not sidecar loading.
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
  checked(await households.a.client.rpc('mutate_normalized_catalog_offer', {
    p_household_id: households.shared.id, p_operation_id: randomUUID(), p_payload: {
      id: product.id, expectedProduct: product, expectedOffer: null, product,
      offer: { usualCents: 320, targetCents: 277, observations: [
        { id: randomUUID(), shop: 'Rewe', date: day, size: 400, unit: 'g', amountCents: 277 }
      ] }
    }
  }));
  await signIn(page, households.a);
  await nav(page, 'Angebote');
  const detail = page.getByRole('region', { name: 'Details: ' + name });
  const buy = button(detail, 'Gekauft: Rewe');
  await expect(buy).toBeEnabled({ timeout: 15000 });
  const before = await items(households, 'purchase');
  const form = formWithSave(page, page);
  await buy.click();
  await expect(label(form, 'Betrag (€)')).toHaveValue('2.77');
  await button(form, 'Abbrechen').click();
  await expect(form).toHaveCount(0);
  expect(await items(households, 'purchase')).toEqual(before);
  expect(await count(households, existing.id)).toBe(existing.closed);

  await buy.click();
  await label(form, 'Neues Geschäft oder abweichenden Namen bestätigen').check();
  await button(form, 'Einkauf speichern').click();
  await expect(form).toHaveCount(0, { timeout: 25000 });
  await waitFor(() => count(households, existing.id)).toBe(existing.closed + 1);
  const purchases = await items(households, 'purchase');
  expect(purchases).toHaveLength(before.length + 1);
  expect(purchases.find(row => row.totalCents === 277)?.lines).toEqual([
    expect.objectContaining({ productId: existing.productId, locationId: existing.locationId, packageCount: 1 })
  ]);
});

test('mixed receipt routes products and expenses, applies an item discount, and rejects a wrong total', async ({ page, ownerHousehold: households }) => {
  test.setTimeout(180000);
  const original = await seedStock(households, 'Fixture oats');
  const purchasesBefore = await items(households, 'purchase');
  const productBefore = await items(households, 'product');
  const stockBefore = await items(households, 'stock');
  await signIn(page, households.a);
  await nav(page, 'Ausgaben');
  await button(page, 'Kassenbon scannen').click();
  const capture = page.getByRole('dialog', { name: 'Kassenbon scannen', exact: true });
  await label(capture, 'Kassenbon aus Galerie auswählen').setInputFiles(await receiptPhoto(page));
  await button(capture, 'Foto übernehmen').click();
  const review = page.getByRole('dialog', { name: 'Kassenbon vorbereitet', exact: true });
  const reviewButton = button(review, 'Einkauf prüfen');
  await expect(reviewButton).toBeEnabled({ timeout: 90000 });
  await reviewButton.click();

  const form = formWithSave(review, page);
  // Individual fieldsets have the actual select field; the outer fieldset has all three.
  const positions = form.locator('fieldset').filter({ has: select(page, 'Zuordnung') });
  await expect(positions).toHaveCount(4);
  const oats = positions.nth(1);
  const rice = positions.nth(2);
  const bread = positions.nth(3);
  await expect(label(oats, 'Beschreibung')).toHaveValue(/HAFERFLOCKEN/u);
  await expect(label(rice, 'Beschreibung')).toHaveValue(/REIS/u);
  await expect(label(bread, 'Beschreibung')).toHaveValue(/BROT/u);
  await label(form, 'Datum').fill('2026-03-16');
  await label(form, 'Neues Geschäft oder abweichenden Namen bestätigen').check();
  await select(oats, 'Zuordnung').selectOption({ label: 'Vorhandenes Produkt' });
  await select(oats, 'Produkt').selectOption(original.productId);
  await select(oats, 'Lagerort').selectOption(original.locationId);
  await label(oats, 'Anzahl').fill('1');
  await select(rice, 'Zuordnung').selectOption({ label: 'Neues Produkt' });
  await select(rice, 'Lagerort').selectOption(original.locationId);
  await label(rice, 'Anzahl').fill('1');
  await label(rice, 'Inhalt je Verpackung').fill('500');
  await select(rice, 'Einheit').selectOption('g');
  await select(bread, 'Zuordnung').selectOption({ label: 'Nur Ausgabe' });
  await form.getByRole('combobox', { name: /Rabatt 1:.*RABATT/iu }).selectOption({ label: 'Position 2: REIS' });

  const expectedTotal = label(form, 'Gesamtbetrag laut Kassenbon (€)');
  await expect(expectedTotal).toHaveValue('7.50');
  await expectedTotal.fill('7.51');
  await button(form, 'Einkauf speichern').click();
  await expect(form.getByRole('alert')).toHaveText('Die Positionen stimmen nicht mit dem Kassenbon-Gesamtbetrag überein.');
  expect(await items(households, 'purchase')).toEqual(purchasesBefore);
  expect(await items(households, 'product')).toEqual(productBefore);
  expect(await items(households, 'stock')).toEqual(stockBefore);

  await expectedTotal.fill('7.50');
  await button(form, 'Einkauf speichern').click();
  await expect(review.getByText('Einkauf erfolgreich erfasst!', { exact: true })).toBeVisible({ timeout: 25000 });
  const purchases = await items(households, 'purchase');
  expect(purchases).toHaveLength(purchasesBefore.length + 1);
  const receipt = purchases.find(row => row.totalCents === 750);
  expect(receipt.lines).toEqual([
    expect.objectContaining({ amountCents: 349, productId: original.productId, packageCount: 1 }),
    expect.objectContaining({ amountCents: 201, description: 'REIS', onOffer: true, packageCount: 1 }),
    expect.objectContaining({ amountCents: 200, description: 'BROT' })
  ]);
  expect(receipt.lines[2].productId ?? null).toBeNull();
  const riceId = receipt.lines[1].productId;
  expect(riceId).toBeTruthy();
  expect(riceId).not.toBe(original.productId);
  expect(await items(households, 'product')).toHaveLength(productBefore.length + 1);
  await waitFor(() => count(households, original.id)).toBe(original.closed + 1);
  expect(await items(households, 'stock')).toContainEqual(
    expect.objectContaining({ productId: riceId, locationId: original.locationId, closed: 1 }));
});

test('voiding a v2 purchase applies the physical recount only to its placement and persists on reload', async ({ page, ownerHousehold: households }) => {
  const original = await seedStock(households, 'E2E Zählbestand', 3, 1);
  const unrelated = await seedStock(households, 'E2E Unberührter Bestand', 4, 1);
  await signIn(page, households.a);
  await nav(page, 'Ausgaben');
  await button(page, 'Einkauf erfassen').click();
  const form = formWithSave(page, page);
  await label(form, 'Beschreibung').fill('E2E Zählbeleg');
  await label(form, 'Betrag (€)').fill('8.73');
  await select(form, 'Zuordnung').selectOption({ label: 'Vorhandenes Produkt' });
  await select(form, 'Produkt').selectOption(original.productId);
  await select(form, 'Lagerort').selectOption(original.locationId);
  await label(form, 'Anzahl').fill('2');
  await button(form, 'Einkauf speichern').click();
  await expect(form).toHaveCount(0, { timeout: 25000 });
  await waitFor(() => count(households, original.id)).toBe(5);
  const receipt = (await items(households, 'purchase')).find(row => row.totalCents === 873);
  expect(receipt).toBeTruthy();
  const historyRow = page.getByRole('table', { name: 'Erfasste Einkäufe' }).getByRole('row').filter({ hasText: /8,73\s*€/u });
  await button(historyRow, 'Fehlerhaften Einkauf stornieren').click();
  const correction = page.getByRole('form', { name: 'Fehlerhaften Einkauf stornieren' });
  await expect(correction.getByRole('spinbutton')).toHaveCount(1);
  await correction.getByRole('spinbutton', { name: /E2E Zählbestand.*bisher 5/u }).fill('2');
  await button(correction, 'Ausgabe stornieren und Bestand korrigieren').click();
  await expect(historyRow.getByRole('status')).toHaveText('Storniert');
  await page.reload();
  await nav(page, 'Ausgaben');
  await expect(historyRow.getByRole('status')).toHaveText('Storniert');
  const corrected = await items(households, 'stock');
  expect(corrected.find(row => row.id === original.id)).toEqual({ ...original, closed: 2 });
  expect(corrected.find(row => row.id === unrelated.id)).toEqual(unrelated);
  expect((await items(households, 'purchase')).find(row => row.id === receipt.id)).toEqual(receipt);
});

test('two accounts cannot both void the same purchase and overwrite the confirmed stock recount', async ({ page, browser, contextOptions, pairedHousehold: households }) => {
  test.setTimeout(120000);
  const { a, b, shared } = households;
  const stock = await seedStock(households, 'Fixture concurrent purchase', 3);
  await signIn(page, a);
  await nav(page, 'Ausgaben');
  await button(page, 'Einkauf erfassen').click();
  const form = formWithSave(page, page);
  await label(form, 'Beschreibung').fill('Fixture concurrent receipt');
  await label(form, 'Betrag (€)').fill('8.19');
  await select(form, 'Zuordnung').selectOption({ label: 'Vorhandenes Produkt' });
  await select(form, 'Produkt').selectOption(stock.productId);
  await select(form, 'Lagerort').selectOption(stock.locationId);
  await label(form, 'Anzahl').fill('2');
  await button(form, 'Einkauf speichern').click();
  await expect(form).toHaveCount(0, { timeout: 25000 });
  await waitFor(() => count(households, stock.id)).toBe(5);
  const receipt = (await items(households, 'purchase')).find(row => row.totalCents === 819);
  expect(receipt).toBeTruthy();
  const history = p => p.getByRole('table', { name: 'Erfasste Einkäufe' }).getByRole('row').filter({ hasText: /8,19\s*€/u });
  const correction = async p => {
    await button(history(p), 'Fehlerhaften Einkauf stornieren').click();
    const card = p.getByRole('form', { name: 'Fehlerhaften Einkauf stornieren' });
    await expect(card.getByRole('spinbutton')).toHaveCount(1);
    return card;
  };
  const workflow = 'void_normalized_expense';
  const endpoint = workflowEndpoint(workflow);
  const peerContext = await browser.newContext({ ...contextOptions, baseURL: test.info().project.use.baseURL });
  let release;
  const held = new Promise(resolve => { release = resolve; });
  try {
    const mine = await correction(page);
    const peer = await peerContext.newPage();
    await signIn(peer, b);
    await nav(peer, 'Ausgaben');
    const theirs = await correction(peer);
    let stale;
    await page.route(endpoint, async route => {
      if (!matchesWorkflowRequest(route.request(), workflow) || stale) return route.fallback();
      stale = route.request().postDataJSON();
      await held;
      return route.fallback();
    });
    await mine.getByRole('spinbutton').fill('1');
    await button(mine, 'Ausgabe stornieren und Bestand korrigieren').click();
    await expect.poll(() => Boolean(stale), { timeout: 15000 }).toBe(true);
    expect(stale.p_payload.stockAdjustments[0].expected.closed).toBe(5);
    await theirs.getByRole('spinbutton').fill('4');
    const confirmed = peer.waitForResponse(r => matchesWorkflowRequest(r.request(), workflow));
    await button(theirs, 'Ausgabe stornieren und Bestand korrigieren').click();
    expect((await confirmed).ok()).toBe(true);
    await expect(history(peer).getByRole('status')).toHaveText('Storniert');
    const rejected = page.waitForResponse(r => matchesWorkflowRequest(r.request(), workflow) &&
      r.request().postDataJSON().p_operation_id === stale.p_operation_id);
    release();
    expect(await (await rejected).json()).toMatchObject({ code: 'PT409' });
    const outbox = page.getByRole('region', { name: 'Synchronisierung', exact: true });
    await expect(outbox.getByText('Synchronisierungskonflikt', { exact: true })).toBeVisible();
    await outbox.getByText('Lokale Vorgänge prüfen', { exact: true }).click();
    page.once('dialog', dialog => dialog.accept());
    await button(outbox, 'Konflikt und ausstehende Eingaben verwerfen').click();
    await expect(outbox).toHaveCount(0);
    await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible();
    await page.reload();
    await nav(page, 'Ausgaben');
    await expect(history(page).getByRole('status')).toHaveText('Storniert');
    expect(await count(households, stock.id)).toBe(4);
    expect((await items(households, 'purchase')).find(row => row.id === receipt.id)).toEqual(receipt);
    expect(checked(await a.client.from('normalized_expense_voids').select('purchase_id').eq('household_id', shared.id)))
      .toEqual([{ purchase_id: receipt.id }]);
    expect((await items(households, 'log')).filter(row => row.id?.startsWith('expense-void:'))).toHaveLength(1);
  } finally {
    release();
    await page.unroute(endpoint);
    await peerContext.close();
  }
});
