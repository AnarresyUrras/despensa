import { test, expect, signIn, nav } from './fixture.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const label = (scope, name) => scope.getByLabel(name, { exact: true });
const select = (scope, name) => scope.getByRole('combobox', { name, exact: true });

async function items({ a, shared }, kind) {
  const { data, error } = await a.client.from('household_items').select('id,data')
    .eq('household_id', shared.id).eq('kind', kind);
  if (error) throw error;
  return data.map(row => row.data);
}

async function persisted(households, kind, predicate) {
  await expect.poll(async () => (await items(households, kind)).filter(predicate).length, { timeout: 15000, message: 'Persisted v2 '+kind }).toBe(1);
  return (await items(households, kind)).find(predicate);
}

async function showLocation(page, name) {
  const disclosure = button(page, 'Lagerort ' + name);
  await expect(disclosure).toBeVisible();
  if (await disclosure.getAttribute('aria-expanded') === 'false') await disclosure.click();
  return page.getByRole('region', { name, exact: true });
}

async function action(scope, menuName, actionName) {
  const direct = button(scope, actionName);
  if (!await direct.isVisible()) await button(scope, menuName).click();
  await expect(direct).toBeVisible();
  return direct;
}

test('creates a pantry location, saves and edits stock, then deletes both in the UI', async ({ page, ownerHousehold: households }) => {
  const locationName = 'E2E Vorratsplatz';
  const productName = 'E2E Vorratsreis';
  await signIn(page, households.a);
  await nav(page, 'Vorrat');
  page.once('dialog', dialog => dialog.accept(locationName));
  await button(page, 'Lagerort hinzufügen').click();
  const location = await persisted(households, 'location', row => row.customName === locationName);
  const stockLocation = (await items(households, 'location')).find(row => row.type === 'cabinet');
  expect(stockLocation).toBeTruthy();
  await button(page, 'Manuell hinzufügen').click();
  const form = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
  await label(form, 'Produkt').fill(productName);
  await select(form, 'Lagerort').selectOption(stockLocation.id);
  await label(form, 'Geschlossene Packungen').fill('2');
  await button(form, 'Im Bestand speichern').click();
  const product = await persisted(households, 'product', row => row.name === productName);
  const stock = await persisted(households, 'stock', row => row.productId === product.id && row.locationId === stockLocation.id && row.closed === 2);
  const region = await showLocation(page, 'Schrank '+stockLocation.number);
  await expect(region.getByText(productName, { exact: true })).toBeVisible();
  await (await action(region, productName + ' Aktionen', productName + ' bearbeiten')).click();
  await label(region, 'Geschlossene Packungen').fill('3');
  await button(region, 'Speichern').click();
  await persisted(households, 'stock', row => row.id === stock.id && row.closed === 3);
  const removeStock = await action(region, productName + ' Aktionen', productName + ' löschen');
  page.once('dialog', dialog => dialog.accept());
  await removeStock.click();
  await expect.poll(async () => (await items(households, 'stock')).some(row => row.id === stock.id)).toBe(false);
  const removeLocation = await action(page, 'Lagerort ' + locationName + ' Aktionen', 'Lagerort ' + locationName + ' löschen');
  page.once('dialog', dialog => dialog.accept());
  await removeLocation.click();
  await expect.poll(async () => (await items(households, 'location')).some(row => row.id === location.id)).toBe(false);
});

test('enters a synthetic EAN manually and saves its reviewed stock placement', async ({ page, ownerHousehold: households }) => {
  const ean = '2000000000015';
  const name = 'E2E Barcode Hafer';
  await page.route('https://world.openfoodfacts.org/api/v2/product/' + ean + '.json?*', route =>
    route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { status: 1, product: { product_name_de: name, product_quantity: 500, product_quantity_unit: 'g' } } }));
  await signIn(page, households.a);
  await nav(page, 'Vorrat');
  await button(page, 'Barcode scannen').click();
  await label(page, 'EAN').fill(ean);
  await button(page, 'OK').click();
  const review = page.getByRole('group', { name: 'Gescanntes Produkt' });
  await expect(review.getByText(name, { exact: true })).toBeVisible();
  await label(review, 'Anzahl').fill('2');
  await button(review, 'Im Bestand speichern').click();
  const product = await persisted(households, 'product', row => row.ean === ean && row.name === name);
  await persisted(households, 'stock', row => row.productId === product.id && row.closed === 2);
});

test('creates and edits catalog prices, then adds a package without booking an expense', async ({ page, ownerHousehold: households }) => {
  await signIn(page, households.a);
  await nav(page, 'Angebote');
  const name = 'E2E Angebotsbohnen';
  const changed = name + ' extra';
  const pantry = (await items(households, 'location')).find(row => row.type === 'cabinet');
  expect(pantry).toBeTruthy();
  await button(page, 'Produkt').click();
  await label(page, 'Name').fill(name);
  await label(page, 'Packungsgröße').fill('400');
  await select(page, 'Einheit').selectOption('g');
  await label(page, 'Üblicher Preis (€)').fill('4.50');
  await label(page, 'Zielpreis (€)').fill('3.50');
  await select(page, 'Üblicher Lagerort').selectOption(pantry.id);
  await button(page, 'Zur Beobachtung hinzufügen').click();
  const created = await persisted(households, 'product', row => row.name === name);
  await button(page, 'Produkt').click();
  const detail = page.getByRole('region', { name: 'Details: ' + name });
  await button(detail, 'Bearbeiten').click();
  await label(page, 'Name').fill(changed);
  await label(page, 'Zielpreis (€)').fill('3.25');
  await button(page, 'Speichern').click();
  await persisted(households, 'product', row => row.id === created.id && row.name === changed);
  const updated = page.getByRole('region', { name: 'Details: ' + changed });
  await button(updated, 'Preis erfassen').click();
  await label(updated, 'Neuer Preis (€)').fill('2.75');
  await button(updated, 'Preis speichern').click();
  await expect(button(updated, 'Preisverlauf (1)')).toBeVisible();
  await expect.poll(async () => {
    const { data, error } = await households.a.client.from('normalized_catalog_offers').select('data')
      .eq('household_id', households.shared.id).eq('product_id', created.id).maybeSingle();
    if (error) throw error;
    return data?.data;
  }).toMatchObject({ targetCents: 325, observations: [expect.objectContaining({ amountCents: 275 })] });
  const spendingBefore = await items(households, 'purchase');
  await button(updated, '1 zum Vorrat').click();
  await persisted(households, 'stock', row => row.productId === created.id && row.locationId === pantry.id && row.closed === 1);
  expect(await items(households, 'purchase')).toEqual(spendingBefore);
});

test('books a normalized expense and voids it without removing its record', async ({ page, ownerHousehold: households }) => {
  await signIn(page, households.a);
  await nav(page, 'Ausgaben');
  const description = 'E2E geprüfte Ausgabe';
  await button(page, 'Einkauf erfassen').click();
  await label(page, 'Beschreibung').fill(description);
  await label(page, 'Betrag (€)').fill('7.61');
  await button(page, 'Einkauf speichern').click();
  const expense = await persisted(households, 'purchase', row => row.totalCents === 761 && row.lines?.some(line => line.description === description));
  const historyRow = page.getByRole('table', { name: 'Erfasste Einkäufe' }).getByRole('row').filter({ hasText: /7,61\s*€/u });
  await button(historyRow, 'Fehlerhaften Einkauf stornieren').click();
  await button(page.getByRole('form', { name: 'Fehlerhaften Einkauf stornieren' }), 'Nur Ausgabe stornieren').click();
  await expect(historyRow.getByRole('status')).toHaveText('Storniert');
  await persisted(households, 'purchase', row => row.id === expense.id && row.totalCents === 761);
});
