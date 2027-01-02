import { test, expect, signIn, nav, fixtureReceiptDraftScope } from './fixture.mjs';

const amountCents = 349;
const amount = '3.49';
const product = 'HAFERFLOCKEN';
const date = '2026-03-16';
const label = (scope, name) => scope.getByLabel(name, { exact: true });
const select = (scope, name) => scope.getByRole('combobox', { name, exact: true });
const persisted = read => expect.poll(read, { timeout: 15000 });
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

// Generate a clean, synthetic photo in Chromium. This deliberately does not
// stub PaddleOCR, the parser, the normalized review, or Supabase.
async function fixturePhoto(page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 1000;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000';
    context.font = 'bold 62px monospace';
    for (const [index, line] of [
      'REWE', '16.03.2026  12:34', 'HAFERFLOCKEN    3,49',
      'SUMME EUR       3,49', 'BAR EUR         3,49'
    ].entries()) context.fillText(line, 88, 140 + 150 * index);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return { name: 'fictional-receipt.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}

async function records(households, kind) {
  const { data, error } = await households.a.client.from('household_items').select('data')
    .eq('household_id', households.shared.id).eq('kind', kind);
  if (error) throw error;
  return data.map(row => row.data);
}

test('reads a receipt photo with real OCR and books the reviewed v2 purchase and stock', async ({ page, context, ownerHousehold: households }) => {
  test.setTimeout(180000);
  await signIn(page, households.a);
  await nav(page, 'Ausgaben');
  const locations = await records(households, 'location');
  const pantry = locations.find(location => location.type === 'cabinet');
  expect(pantry).toBeTruthy();
  const purchasesBefore = await records(households, 'purchase');
  const stockBefore = await records(households, 'stock');

  await button(page, 'Kassenbon scannen').click();
  const capture = page.getByRole('dialog', { name: 'Kassenbon scannen', exact: true });
  await label(capture, 'Kassenbon aus Galerie auswählen').setInputFiles(await fixturePhoto(page));
  await button(capture, 'Foto übernehmen').click();
  const review = page.getByRole('dialog', { name: 'Kassenbon vorbereitet', exact: true });
  await expect(review.getByText('Hauptleser: PaddleOCR', { exact: true })).toBeVisible({ timeout: 90000 });
  await expect(button(review,'Einkauf speichern')).toBeVisible({timeout:90000});
  await expect(button(review,'Einkauf prüfen')).toHaveCount(0);

  const form = review.locator('form').filter({ has: button(page, 'Einkauf speichern') });
  const line = form.locator('fieldset.receipt-review-line').last();
  await expect(line.locator('details.receipt-line-fields')).toHaveJSProperty('open', true);
  await expect(label(line, 'Beschreibung')).toHaveValue(new RegExp(product, 'iu'));
  await expect(label(line, 'Betrag (€)')).toHaveValue(amount);
  await expect(label(form, 'Gesamtbetrag laut Kassenbon (€)')).toHaveValue(amount);
  await expect(label(form, 'Geschäft')).toHaveValue(/REWE/iu);
  expect(await records(households, 'purchase')).toEqual(purchasesBefore);
  expect(await records(households, 'stock')).toEqual(stockBefore);

  await label(form, 'Datum').fill(date);
  await label(form, 'Neues Geschäft oder abweichenden Namen bestätigen').check();
  await button(line, 'Neues Produkt').click();
  await expect(select(line, 'Zuordnung')).toHaveValue('new');
  await select(line, 'Lagerort').selectOption(pantry.id);
  await label(line, 'Anzahl').fill('1');
  await label(line, 'Inhalt je Verpackung').fill('0.5');
  await select(line, 'Einheit').selectOption('kg');
  // The actual authenticated purchase draft survives a PWA/page eviction.
  const expectedDraftScope = await fixtureReceiptDraftScope(households);
  const stored = () => page.evaluate(scope => new Promise((resolve, reject) => {
    const open = indexedDB.open('squiroo-receipt-drafts-v1', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('drafts')) { db.close(); return resolve(null); }
      const tx = db.transaction('drafts', 'readonly');
      const read = tx.objectStore('drafts').get(scope);
      read.onsuccess = () => resolve(read.result?.draft?.snapshot?.formDraft ?? null);
      tx.oncomplete = () => db.close();
    };
  }), expectedDraftScope);
  await expect.poll(async () => (await stored())?.lines?.at(-1)?.packSize?.toString()).toBe('0.5');
  const purchaseId = (await stored()).id;
  // A phone can drop connectivity while locked without actually reloading
  // the app. Reconnecting re-verifies the household and resets its UI.
  await context.setOffline(true);
  try {
    await expect(page.locator('[data-sync-state]')).toHaveAttribute('data-sync-state', 'offline');
    expect((await stored()).id).toBe(purchaseId);
  } finally { await context.setOffline(false); }
  await expect(page.locator('[data-sync-state]')).toHaveAttribute('data-sync-state', 'success', { timeout: 30000 });
  await expect(form).toBeVisible({ timeout: 25000 });
  await expect(label(form, 'Datum')).toHaveValue(date);
  const fields = line.locator('details.receipt-line-fields');
  if (!await fields.evaluate(element => element.open)) await fields.locator('summary').click();
  await expect(select(line, 'Zuordnung')).toHaveValue('new');
  await expect(select(line, 'Lagerort')).toHaveValue(pantry.id);
  await expect(label(line, 'Inhalt je Verpackung')).toHaveValue('0.5');
  await expect(select(line, 'Einheit')).toHaveValue('kg');
  expect((await stored()).id).toBe(purchaseId);
  expect(await records(households, 'purchase')).toEqual(purchasesBefore);
  expect(await records(households, 'stock')).toEqual(stockBefore);
  // A real process eviction is a separate recovery path.
  await page.reload();
  await expect(form).toBeVisible({ timeout: 25000 });
  await expect(label(form, 'Datum')).toHaveValue(date);
  await expect(label(line, 'Beschreibung')).toHaveValue(new RegExp(product, 'iu'));
  await line.locator('summary').click();
  await expect(label(line, 'Inhalt je Verpackung')).toBeVisible();
  await expect(label(line, 'Inhalt je Verpackung')).toHaveValue('0.5');
  await expect(select(line, 'Einheit')).toHaveValue('kg');
  expect((await stored()).id).toBe(purchaseId);
  expect(await records(households, 'purchase')).toEqual(purchasesBefore);
  expect(await records(households, 'stock')).toEqual(stockBefore);

  await button(form, 'Einkauf speichern').click();
  await expect(review.getByText('Einkauf erfolgreich erfasst!', { exact: true })).toBeVisible({ timeout: 25000 });

  await persisted(async () => (await records(households, 'purchase')).filter(row =>
    row.date === date && row.totalCents === amountCents &&
    row.lines?.some(item => item.description.includes(product) && item.locationId === pantry.id)).length).toBe(1);
  const receipts = await records(households, 'purchase');
  const receipt = receipts.find(row => row.date === date && row.lines?.some(item => item.description.includes(product)));
  expect(receipt.id).toBe(purchaseId);
  const purchasedLine = receipt.lines.find(item => item.description.includes(product));
  expect(purchasedLine).toMatchObject({ amountCents, packageCount: 1, packSize: 500, packUnit: 'g' });
  await persisted(async () => (await records(households, 'stock')).filter(row =>
    row.productId === purchasedLine.productId && row.locationId === pantry.id && row.closed === 1)).toHaveLength(1);
  // A crash after server confirmation must not resurrect a writable receipt.
  await page.reload();
  await expect(review.getByText('Einkauf erfolgreich erfasst!', { exact: true })).toBeVisible({ timeout: 25000 });
  await expect(button(review, 'Einkauf speichern')).toHaveCount(0);
  expect((await records(households, 'purchase')).filter(row => row.id === purchaseId)).toHaveLength(1);
  await button(review, 'Foto verwerfen').click();
  await expect(review).toHaveCount(0);
  await expect.poll(stored).toBeNull();
  await page.reload();
  await expect(page.locator('[data-sync-state]')).toHaveAttribute('data-sync-state', 'success', { timeout: 30000 });
  await expect(review).toHaveCount(0);
  expect((await records(households, 'purchase')).filter(row => row.id === purchaseId)).toHaveLength(1);
  await nav(page, 'Angebote');
  const tracked = page.locator('.ux07-product-list');
  const paidProduct = tracked.getByRole('button', { name: new RegExp(product, 'iu') });
  await expect(paidProduct).toBeVisible({ timeout: 20000 });
  await expect(paidProduct).toContainText(/6,98\s*€/u);
  await paidProduct.click();
  const detail = page.getByRole('region', { name: new RegExp('Details: ' + product, 'iu') });
  await expect(detail.getByText('Bestätigter Einkauf', { exact: true })).toBeVisible();
  await expect(detail.getByText('Geschätzt üblich', { exact: true })).toBeVisible();
  await expect(detail.locator('.ux07-price-summary strong')).toHaveText([/3,49\s*€/u, '–', /3,49\s*€/u]);


  // A fresh scan of the same receipt reuses the actual committed product data.
  // Merely opening review must not write a second purchase or increase stock.
  await nav(page, 'Ausgaben');
  const stockAfter = await records(households, 'stock');
  const purchaseAfter = await records(households, 'purchase');
  await button(page, 'Kassenbon scannen').click();
  await label(capture, 'Kassenbon aus Galerie auswählen').setInputFiles(await fixturePhoto(page));
  await button(capture, 'Foto übernehmen').click();
  await expect(button(review,'Einkauf speichern')).toBeVisible({timeout:90000});
  await expect(line.locator('.receipt-line-summary')).toContainText(new RegExp(product,'iu'));
  await expect(line.getByText(/Erkannt:/u)).toBeVisible();
  if(!await fields.evaluate(element=>element.open)) await fields.locator('summary').click();
  await expect(select(line,'Zuordnung')).toHaveValue('existing');
  await expect(select(line, 'Produkt')).toHaveValue(purchasedLine.productId);
  await expect(select(line, 'Lagerort')).toHaveValue(pantry.id);
  await expect(label(line, 'Inhalt je Verpackung')).toHaveValue('500');
  expect(await records(households, 'purchase')).toEqual(purchaseAfter);
  expect(await records(households, 'stock')).toEqual(stockAfter);
});

// A synthetic multi-line NORMA receipt, without real customer or payment data.
// The footer amounts and per-unit price lines are evidence, not products.
test('reads NORMA quantity lines and deposit, excludes subtotal/payment and keeps date missing', async ({ page, ownerHousehold: households }) => {
  test.setTimeout(180000);
  await signIn(page, households.a);
  await nav(page, 'Ausgaben');
  const purchases = await records(households, 'purchase');
  const stock = await records(households, 'stock');
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 3072;
    canvas.height = 3072;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000';
    // This canvas was also exercised directly against the local WASM engine
    // at a mobile viewport, before starting this authenticated fixture.
    context.font = 'bold 110px monospace';
    for (const [index, row] of [
      'NORMA', 'BERLIN', 'BUDWEISER LAGER', '4 x 0,99 3,96 B',
      'MW-PFAND 1 FLASCHE', '4 x 0,08 0,32 B',
      'NUERNBERGER OBLATEN 2,89 A', 'MIX MAX KLEINKUCHEN 2,49 A',
      'DOMINOSTEINE 2,99 A', 'BAGUETTE-BROETCHEN', '2 x 0,59 1,18 A',
      'EINKAUFSWERT 13,83', 'SUMME 13,83', 'GEGEBEN', 'MASTERCARD 13,83'
    ].entries()) context.fillText(row, 120, 190 + 192 * index);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await button(page, 'Kassenbon scannen').click();
  const capture = page.getByRole('dialog', { name: 'Kassenbon scannen', exact: true });
  await label(capture, 'Kassenbon aus Galerie auswählen').setInputFiles({
    name: 'fictional-norma-receipt.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64')
  });
  await button(capture, 'Foto übernehmen').click();
  const review = page.getByRole('dialog', { name: 'Kassenbon vorbereitet', exact: true });
  await expect(review.getByText('Hauptleser: PaddleOCR', { exact: true })).toBeVisible({ timeout: 90000 });
  await expect(button(review,'Einkauf speichern')).toBeVisible({timeout:90000});
  await expect(review.getByRole('status').filter({ hasText: /Positionen: 6.*13,83/u })).toBeVisible();
  const form = review.locator('form').filter({ has: button(page, 'Einkauf speichern') });
  await expect(label(form, 'Geschäft')).toHaveValue(/NORMA/iu);
  await expect(label(form, 'Datum')).toHaveValue('');
  await expect(label(form, 'Gesamtbetrag laut Kassenbon (€)')).toHaveValue('13.83');
  const lines = form.locator('fieldset.receipt-review-line');
  await expect(lines).toHaveCount(6);
  await expect(lines.nth(1).locator('details')).toHaveJSProperty('open',false);
  await lines.nth(1).locator('summary').click();
  await expect(lines.nth(1).getByRole('combobox', { name: 'Zuordnung' })).toHaveValue('expense');
  await expect(lines.nth(1).getByText(/Pfand · nur Ausgabe/iu)).toBeVisible();
  await expect(lines.first().locator('.receipt-line-summary')).toContainText(/BUDWEISER/i);
  await expect(lines.last().locator('.receipt-line-summary')).toContainText(/BAGUETTE/i);
  await expect(lines.first().locator('details')).toHaveJSProperty('open', true);
  await expect(review.getByText('Positionen bereit: 1 · zu klären: 5')).toBeVisible();
  await select(lines.first(), 'Zuordnung').selectOption({ label: 'Neues Produkt' });
  await expect(label(lines.first(), 'Anzahl')).toHaveValue('4');
  await select(lines.last(), 'Zuordnung').selectOption({ label: 'Neues Produkt' });
  await expect(label(lines.last(), 'Anzahl')).toHaveValue('2');
  expect(await records(households, 'purchase')).toEqual(purchases);
  expect(await records(households, 'stock')).toEqual(stock);
  await button(review, 'Foto verwerfen').click();
  await expect(review).toHaveCount(0);
});
