import { test, expect, signIn, nav } from './fixture.mjs';

const amountCents = 349;
const amount = '3.49';
const product = 'HAFERFLOCKEN';
const date = '2026-03-16';
const label = (scope, name) => scope.getByLabel(name, { exact: true });
const select = (scope, name) => scope.getByRole('combobox', { name, exact: true });
const persisted = read => expect.poll(read, { timeout: 15000 });
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

// Generate a clean, synthetic photo in Chromium. This deliberately does not
// stub Tesseract, the parser, the normalized review, or Supabase.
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

test('reads a receipt photo with real OCR and books the reviewed v2 purchase and stock', async ({ page, ownerHousehold: households }) => {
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
  const reviewButton = button(review, 'Einkauf prüfen');
  await expect(reviewButton).toBeEnabled({ timeout: 90000 });
  await reviewButton.click();

  const form = review.locator('form').filter({ has: button(page, 'Einkauf speichern') });
  const line = form.locator('fieldset').filter({ has: label(page, 'Beschreibung') }).last();
  await expect(label(line, 'Beschreibung')).toHaveValue(new RegExp(product, 'iu'));
  await expect(label(line, 'Betrag (€)')).toHaveValue(amount);
  await expect(label(form, 'Gesamtbetrag laut Kassenbon (€)')).toHaveValue(amount);
  await expect(label(form, 'Geschäft')).toHaveValue(/REWE/iu);
  expect(await records(households, 'purchase')).toEqual(purchasesBefore);
  expect(await records(households, 'stock')).toEqual(stockBefore);

  await label(form, 'Datum').fill(date);
  await label(form, 'Neues Geschäft oder abweichenden Namen bestätigen').check();
  await select(line, 'Zuordnung').selectOption({ label: 'Neues Produkt' });
  await select(line, 'Lagerort').selectOption(pantry.id);
  await label(line, 'Anzahl').fill('1');
  await label(line, 'Inhalt je Verpackung').fill('500');
  await select(line, 'Einheit').selectOption('g');
  // The actual authenticated purchase draft survives a PWA/page eviction.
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
  }), JSON.stringify([households.a.id, households.shared.id]));
  await expect.poll(async () => (await stored())?.lines?.at(-1)?.packSize?.toString()).toBe('500');
  const purchaseId = (await stored()).id;
  await page.reload();
  await expect(form).toBeVisible({ timeout: 25000 });
  await expect(label(form, 'Datum')).toHaveValue(date);
  await expect(label(line, 'Beschreibung')).toHaveValue(new RegExp(product, 'iu'));
  await expect(label(line, 'Inhalt je Verpackung')).toHaveValue('500');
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

});
