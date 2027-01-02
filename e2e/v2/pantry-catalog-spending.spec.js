import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';
import { v2ApiUrl } from './environment.mjs';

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
  await button(page, 'Produkt hinzufügen').click();
  const form = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
  await label(form, 'Produkt').fill(productName);
  await select(form, 'Lagerort').selectOption(stockLocation.id);
  await label(form, 'Geschlossene Packungen').fill('2');
  await form.getByRole('button', { name: /^(Neues Produkt im Bestand speichern|Im Bestand speichern)$/u }).click();
  const product = await persisted(households, 'product', row => row.name === productName);
  const stock = await persisted(households, 'stock', row => row.productId === product.id && row.locationId === stockLocation.id && row.closed === 2);
  const region = await showLocation(page, 'Schrank '+stockLocation.number);
  await expect(region.getByText(productName, { exact: true })).toBeVisible();
  await (await action(region, productName + ' Aktionen', productName + ' bearbeiten')).click();
  await label(region, 'Geschlossene Packungen').fill('3');
  await button(region, 'Speichern').click();
  await persisted(households, 'stock', row => row.id === stock.id && row.closed === 3);
  // Inventory-only products are not offer references and can be registered
  // manually without creating a duplicate master or modifying stock.
  await nav(page, 'Angebote');
  await expect(page.locator('.ux07-product-list').getByRole('button', { name: new RegExp(productName) })).toHaveCount(0);
  await button(page, 'Produkt').click();
  await select(page, 'Vorhandenem Produkt einen Referenzpreis geben').selectOption(product.id);
  await expect(label(page, 'Name')).toHaveValue(productName);
  await label(page, 'Üblicher Preis (€)').fill('2.50');
  await select(page, 'Supermarkt des üblichen Preises').selectOption('Lidl');
  await button(page, 'Speichern').click();
  const tracked = page.locator('.ux07-product-list').getByRole('button', { name: new RegExp(productName) });
  await expect(tracked).toBeVisible({ timeout: 15000 });
  await expect(tracked).toContainText('Üblicher Supermarkt: Lidl');
  const readOffer = async () => {
    const { data, error } = await households.a.client.from('normalized_catalog_offers').select('data')
      .eq('household_id', households.shared.id).eq('product_id', product.id).maybeSingle();
    if (error) throw error;
    return data?.data;
  };
  await expect.poll(readOffer).toMatchObject({usualCents:250, usualRetailer:'Lidl', targetCents:0, observations:[]});
  await tracked.click();
  const detail = page.getByRole('region', {name:'Details: '+productName});
  const supermarket = detail.getByRole('row', {name:/Lidl/});
  await expect(supermarket.getByRole('rowheader')).toContainText('Üblich:');
  await expect(supermarket.getByText('Kein Preis erfasst')).toBeVisible();
  expect(await items(households,'purchase')).toEqual([]);
  expect((await items(households, 'product')).filter(row => row.name === productName)).toHaveLength(1);
  await persisted(households, 'stock', row => row.id === stock.id && row.closed === 3);
  await nav(page, 'Vorrat');
  await showLocation(page, 'Schrank '+stockLocation.number);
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
  await label(page, 'Durchschnittsgewicht pro Stück (g)').fill('100.5');
  await button(page, 'Speichern').click();
  await persisted(households, 'product', row => row.id === created.id && row.name === changed && row.averageItemGrams === 100.5);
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
  await button(updated, 'Bearbeiten').click();
  await expect(label(page, 'Durchschnittsgewicht pro Stück (g)')).toHaveValue('100.5');
  await label(page, 'Durchschnittsgewicht pro Stück (g)').fill('');
  await button(page, 'Speichern').click();
  await persisted(households, 'product', row => row.id === created.id && row.averageItemGrams === null);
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

test('price history removal preserves stock, referenced catalog products are protected and unused entries are deletable', async ({ page, ownerHousehold: households }) => {
  const { a, shared } = households;
  async function rpc(action, payload) {
    const { data, error } = await a.client.rpc(action, { p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: payload });
    expect(error).toBeNull();
    return data;
  }
  const name = 'Fixture protected catalog';
  const unused = 'Fixture unused catalog';
  const location = (await items(households, 'location')).find(row => row.type === 'cabinet');
  const existing = await rpc('create_normalized_manual_stock', {
    name, ean: '', locationId: location.id, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 400, packUnit: 'g', closed: 3, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
  });
  const product = (await items(households, 'product')).find(row => row.id === existing.productId);
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
  const offer = { usualCents: 320, targetCents: 277, observations: [
    { id: randomUUID(), date: day, shop: 'Rewe', size: 400, unit: 'g', amountCents: 250 }
  ] };
  await rpc('mutate_normalized_catalog_offer', { id: product.id, expectedProduct: product, expectedOffer: null, product, offer });
  const unusedId = 'product-' + randomUUID();
  const unusedProduct = { id: unusedId, name: unused, ean: '', categoryId: null, defaultLocationId: location.id,
    stockUnit: 'packages', packSize: 400, packUnit: 'g' };
  await rpc('mutate_normalized_catalog_offer', { id: unusedId, expectedProduct: null, expectedOffer: null,
    product: unusedProduct, offer: { ...offer, observations: [] } });
  const before = await items(households, 'stock');
  const expenses = await items(households, 'purchase');
  const readOffer = async id => {
    const { data, error } = await a.client.from('normalized_catalog_offers').select('data').eq('household_id', shared.id).eq('product_id', id).maybeSingle();
    expect(error).toBeNull();
    return data?.data ?? null;
  };
  await signIn(page, a);
  await nav(page, 'Angebote');
  await page.getByRole('button', { name: new RegExp(name) }).click();
  const detail = page.getByRole('region', { name: 'Details: ' + name });
  await button(detail, 'Preisverlauf (1)').click();
  await button(detail, 'Eintrag löschen').click();
  await expect.poll(() => readOffer(product.id)).toMatchObject({ usualCents: 320, targetCents: 277, observations: [] });
  await expect(button(detail, 'Preisverlauf (0)')).toBeVisible();
  expect(await items(households, 'stock')).toEqual(before);
  expect(await items(households, 'purchase')).toEqual(expenses);
  await page.getByRole('button', { name: new RegExp(unused) }).click();
  const unusedDetail = page.getByRole('region', { name: 'Details: ' + unused });
  page.once('dialog', dialog => dialog.accept());
  await button(unusedDetail, 'Löschen').click();
  await expect.poll(async () => (await items(households, 'product')).some(row => row.id === unusedId)).toBe(false);
  await expect.poll(() => readOffer(unusedId)).toBeNull();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  const endpoint = new URL('/rest/v1/rpc/mutate_normalized_catalog_offer', v2ApiUrl()).href;
  const rejected = page.waitForResponse(r => r.url() === endpoint && r.request().method() === 'POST' &&
    r.request().postDataJSON().p_payload.product === null);
  page.once('dialog', dialog => dialog.accept());
  await button(detail, 'Löschen').click();
  expect(await (await rejected).json()).toMatchObject({ code: 'PT409' });
  const outbox = page.getByRole('region', { name: 'Synchronisierung', exact: true });
  await expect(outbox.getByText('Synchronisierungskonflikt', { exact: true })).toBeVisible();
  await outbox.getByText('Lokale Vorgänge prüfen', { exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await button(outbox, 'Konflikt und ausstehende Eingaben verwerfen').click();
  await expect(outbox).toHaveCount(0);
  await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible();
  expect((await items(households, 'product')).find(row => row.id === product.id)).toEqual(product);
  expect(await items(households, 'stock')).toEqual(before);
  expect(await items(households, 'purchase')).toEqual(expenses);
});

test('confirmed paid prices enter product timelines, regular trends use comparable periods, voids remove only paid observations', async ({ page, ownerHousehold: households }) => {
  test.setTimeout(120000);
  const { a, shared } = households;
  const name = 'Fixture price analysis rice';
  const location = (await items(households, 'location')).find(row => row.type === 'cabinet');
  const rpc = async (action, payload) => {
    const { data, error } = await a.client.rpc(action, { p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: payload });
    expect(error).toBeNull();
    return data;
  };
  const existing = await rpc('create_normalized_manual_stock', {
    name, ean: '', locationId: location.id, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 500, packUnit: 'g', closed: 1, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
  });
  const product = (await items(households, 'product')).find(row => row.id === existing.productId);
  const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
  const ago = days => new Date(Date.parse(localDay + 'T00:00:00Z') - days * 86400000).toISOString().slice(0, 10);
  await rpc('mutate_normalized_catalog_offer', { id: product.id, expectedProduct: product, expectedOffer: null, product,
    offer: { usualCents: 320, targetCents: 200, observations: [
      { id: randomUUID(), date: localDay, shop: 'Fixture Preis Markt', size: 500, unit: 'g', amountCents: 210 }
    ] } });
  await signIn(page, a);
  await nav(page, 'Ausgaben');
  const book = async (days, amount, offerStatus, quantity = '1', coupon = '') => {
    await button(page, 'Einkauf erfassen').click();
    const form = page.locator('form').filter({ has: button(page, 'Einkauf speichern') });
    await label(form, 'Datum').fill(ago(days));
    await label(form, 'Geschäft').fill('Fixture Preis Markt');
    await label(form, 'Neues Geschäft oder abweichenden Namen bestätigen').check();
    await label(form, 'Beschreibung').fill(name);
    await label(form, 'Betrag (€)').fill(amount);
    await select(form, 'Zuordnung').selectOption('existing');
    await select(form, 'Produkt').selectOption(product.id);
    await select(form, 'Lagerort').selectOption(location.id);
    await label(form, 'Anzahl').fill(quantity);
    await select(form, 'Angebot').selectOption(offerStatus);
    if (coupon) await label(form, 'Gesamtgutschein (€)').fill(coupon);
    await button(form, 'Einkauf speichern').click();
    await expect(form).toHaveCount(0, { timeout: 25000 });
  };
  // Baseline €2/kg, recent regular €4/kg for two packs and unallocated coupon.
  await book(40, '1.00', 'no');
  await book(0, '4.00', 'no', '2', '0.50');
  await book(0, '0.90', 'yes');
  await book(0, '1.30', '');
  const purchases = await items(households, 'purchase');
  expect(purchases).toHaveLength(4);
  const regular = purchases.find(row => row.totalCents === 350);
  expect(regular.lines[0]).toMatchObject({ amountCents: 400, packSize: 500, packageCount: 2, onOffer: false });
  await button(page, 'Analyse').click();
  await page.getByText('Produktpreisentwicklung', { exact: true }).click();
  const trends = page.locator('.price-analysis').filter({ has: page.getByText('Produktpreisentwicklung', { exact: true }) });
  await expect(trends.getByText('+100%', { exact: true })).toBeVisible();
  await expect(trends.getByText(/Preisbeobachtungen: 1 → 1/u)).toBeVisible();
  await nav(page, 'Angebote');
  await page.getByRole('button', { name: new RegExp(name, 'u') }).click();
  const history = page.getByRole('region', { name: 'Erfasste Produktpreise' });
  await history.getByText('Erfasste Produktpreise', { exact: true }).click();
  await expect(history.getByText('5 erfasste Preise', { exact: true })).toBeVisible();
  await expect(history.getByText(/Bezahlt · Regulär · 2 × 500 g · 4,00\s*€/u)).toBeVisible();
  await expect(history.getByText(/Angebot beim Kauf/u)).toBeVisible();
  await expect(history.getByText(/Angebotsstatus unbekannt/u)).toBeVisible();
  await expect(history.getByText(/Manuell beobachtet · 1 × 500 g/u)).toBeVisible();
  await expect.poll(() => history.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await items(households, 'purchase')).toEqual(purchases);
  await nav(page, 'Ausgaben');
  const expense = page.getByRole('table', { name: 'Erfasste Einkäufe' }).getByRole('row').filter({ hasText: /1,30\s*€/u });
  await button(expense, 'Fehlerhaften Einkauf stornieren').click();
  await button(page.getByRole('form', { name: 'Fehlerhaften Einkauf stornieren' }), 'Nur Ausgabe stornieren').click();
  await expect(expense.getByRole('status')).toHaveText('Storniert');
  await nav(page, 'Angebote');
  await page.getByRole('button', { name: new RegExp(name, 'u') }).click();
  await history.getByText('Erfasste Produktpreise', { exact: true }).click();
  await expect(history.getByText('4 erfasste Preise', { exact: true })).toBeVisible();
  await expect(history.getByText(/Angebotsstatus unbekannt/u)).toHaveCount(0);
  await expect(history.getByText(/Manuell beobachtet · 1 × 500 g/u)).toBeVisible();
  expect(await items(households, 'purchase')).toEqual(purchases);
});

test('corrects package metadata on a purchased product without a manual reference price', async ({ page, ownerHousehold: households }) => {
  const { a, shared } = households;
  const name = 'Fixture beverage size correction';
  const location = (await items(households, 'location')).find(row => row.type === 'cabinet');
  const existing = await a.client.rpc('create_normalized_manual_stock', { p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: {
    name, ean: '', locationId: location.id, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 330, packUnit: 'ml', closed: 3, opened: 1,
    openedRemaining: 200, remainingEstimated: true, min: 0, expiry: ''
  }});
  expect(existing.error).toBeNull();
  const product = (await items(households, 'product')).find(row => row.id === existing.data.productId);
  await signIn(page, a);
  await nav(page, 'Ausgaben');
  await button(page, 'Einkauf erfassen').click();
  const form = page.locator('form').filter({ has: button(page, 'Einkauf speichern') });
  await label(form, 'Geschäft').fill('Fixture size market');
  await label(form, 'Neues Geschäft oder abweichenden Namen bestätigen').check();
  await label(form, 'Beschreibung').fill(name);
  await label(form, 'Betrag (€)').fill('2.30');
  await select(form, 'Zuordnung').selectOption('existing');
  await select(form, 'Produkt').selectOption(product.id);
  await select(form, 'Lagerort').selectOption(location.id);
  await label(form, 'Anzahl').fill('1');
  await select(form, 'Angebot').selectOption('no');
  await button(form, 'Einkauf speichern').click();
  await expect(form).toHaveCount(0, { timeout: 25000 });
  const stockBefore = (await items(households, 'stock')).find(row => row.id === existing.data.stockId);
  expect(stockBefore).toMatchObject({ closed: 4, opened: 1, openedRemaining: 200, remainingEstimated: true });
  const purchases = await items(households, 'purchase');
  expect(purchases).toHaveLength(1);
  expect(purchases[0].lines[0]).toMatchObject({ packSize: 330, packUnit: 'ml', packageCount: 1, amountCents: 230 });
  const readOffer = async () => {
    const { data, error } = await a.client.from('normalized_catalog_offers').select('data').eq('household_id', shared.id).eq('product_id', product.id).maybeSingle();
    expect(error).toBeNull();
    return data ?? null;
  };
  expect(await readOffer()).toBeNull();
  await nav(page, 'Angebote');
  const productButton = page.locator('.ux07-product-list').getByRole('button', { name: new RegExp(name, 'u') });
  await productButton.click();
  const detail = page.getByRole('region', { name: 'Details: ' + name });
  await button(detail, 'Bearbeiten').click();
  const size = label(page, 'Packungsgröße');
  await expect(size).toHaveValue('330');
  await expect(label(page, 'Üblicher Preis (€)')).toHaveValue('');
  await expect(label(page, 'Zielpreis (€)')).toHaveValue('');
  await size.fill('100');
  await button(page, 'Speichern').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Restmenge' })).toBeVisible();
  await size.fill('500');
  await select(page, 'Einheit').selectOption('g');
  await button(page, 'Speichern').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Restmenge' })).toBeVisible();
  await select(page, 'Einheit').selectOption('ml');
  page.once('dialog', dialog => dialog.dismiss());
  await button(page, 'Speichern').click();
  await expect(size).toHaveValue('500');
  expect((await items(households, 'product')).find(row => row.id === product.id)).toEqual(product);
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Speichern').click();
  await persisted(households, 'product', row => row.id === product.id && row.packSize === 500 && row.packUnit === 'ml');
  await expect(detail).toBeVisible({ timeout: 15000 });
  await expect(detail.getByText(/500 ml/u)).toBeVisible();
  expect((await items(households, 'stock')).find(row => row.id === stockBefore.id)).toEqual(stockBefore);
  expect(await items(households, 'purchase')).toEqual(purchases);
  expect(await readOffer()).toBeNull();
  await page.reload();
  await nav(page, 'Angebote');
  await productButton.click();
  await button(detail, 'Bearbeiten').click();
  await expect(size).toHaveValue('500');
  await expect(label(page, 'Üblicher Preis (€)')).toHaveValue('');
  await expect(label(page, 'Zielpreis (€)')).toHaveValue('');
});

test('retains the past package price after correcting pieces to volume, without a fabricated price per litre', async ({ page, ownerHousehold: households }) => {
  const { a, shared } = households;
  const id = 'product-' + randomUUID();
  const purchaseId = randomUUID();
  const name = 'Fixture receipt beverage';
  const location = (await items(households, 'location')).find(row => row.type === 'cabinet');
  const receipt = await a.client.rpc('register_normalized_purchase', { p_household_id: shared.id, p_operation_id: purchaseId, p_purchase: {
    id: purchaseId, date: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date()),
    store: 'Fixture receipt market', retailerId: 'retailer-' + randomUUID(), createRetailer: true,
    currency: 'EUR', totalCents: 396, couponCents: 0,
    newProducts: [{ id, name, categoryId: null, ean: '', stockUnit: 'packages' }],
    lines: [{ id: 'line-1', description: name, productId: id, locationId: location.id, packageCount: 4,
      packSize: 1, packUnit: 'pieces', amountCents: 396, onOffer: null }]
  }});
  expect(receipt.error).toBeNull();
  const stockBefore = await items(households, 'stock');
  const purchases = await items(households, 'purchase');
  expect(purchases[0].lines[0]).toMatchObject({ packageCount: 4, packSize: 1, packUnit: 'pieces', amountCents: 396 });
  await signIn(page, a);
  await nav(page, 'Angebote');
  const row = page.locator('.ux07-product-list').getByRole('button', { name: new RegExp(name, 'u') });
  const detail = page.getByRole('region', { name: 'Details: ' + name });
  await row.click();
  await expect(detail.locator('.ux07-price-summary strong')).toHaveText([/0,99\s*€/u, '–', /0,99\s*€/u]);
  await expect(detail.getByText('Geschätzt üblich', { exact: true })).toBeVisible();
  await button(detail, 'Bearbeiten').click();
  await expect(label(page, 'Üblicher Preis (€)')).toHaveValue('');
  await label(page, 'Packungsgröße').fill('500');
  await select(page, 'Einheit').selectOption('ml');
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Speichern').click();
  await persisted(households, 'product', product => product.id === id && product.packSize === 500 && product.packUnit === 'ml');
  await expect(detail.getByText(/Einheit nicht vergleichbar/u)).toBeVisible({ timeout: 15000 });
  await page.reload();
  await nav(page, 'Angebote');
  await row.click();
  await expect(detail.getByText(/500 ml/u)).toBeVisible();
  await expect(detail.getByText(/Letzter Einkauf.*3,96\s*€.*0,99\s*€.*Einheit nicht vergleichbar/u)).toBeVisible();
  await expect(detail.locator('.ux07-price-summary strong')).toHaveText(['–', '–', '–']);
  await expect(detail.getByText('Grundpreis üblich: –', { exact: true })).toBeVisible();
  await expect(button(detail, 'Gekauft')).toBeDisabled();
  expect(await items(households, 'stock')).toEqual(stockBefore);
  expect(await items(households, 'purchase')).toEqual(purchases);
  const { data: offer, error } = await a.client.from('normalized_catalog_offers').select('data').eq('household_id', shared.id).eq('product_id', id).maybeSingle();
  expect(error).toBeNull();
  expect(offer).toBeNull();
});

test('corrects a selected historical package while retaining paid amount, other sizes and stock', async ({ page, ownerHousehold: households }) => {
  const {a,shared}=households;
  const id='product-'+randomUUID(), name='Fixture corrected historical drink';
  const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin'}).format(new Date());
  const location=(await items(households,'location')).find(row=>row.type==='cabinet');
  const retailer='retailer-'+randomUUID();
  const buy=async (description,size,amount,first)=>{
    const purchaseId=randomUUID();
    const response=await a.client.rpc('register_normalized_purchase',{p_household_id:shared.id,p_operation_id:purchaseId,p_purchase:{
      id:purchaseId,date,store:'Fixture historical market',retailerId:retailer,createRetailer:first,currency:'EUR',totalCents:amount,couponCents:0,
      ...(first?{newProducts:[{id,name,categoryId:null,ean:'',stockUnit:'packages'}]}:{}),
      lines:[{id:'row',description,productId:id,locationId:location.id,packageCount:4,packSize:size,packUnit:'ml',amountCents:amount,onOffer:false}] }});
    expect(response.error).toBeNull();
    return purchaseId;
  };
  const updateProductSize=async packSize=>{
    const current=(await items(households,'product')).find(row=>row.id===id);
    const stocks=(await items(households,'stock')).filter(row=>row.productId===id).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    const result=await a.client.rpc('mutate_normalized_catalog_offer',{p_household_id:shared.id,p_operation_id:randomUUID(),
      p_payload:{id,expectedProduct:current,product:{...current,packSize},expectedOffer:null,offer:null,expectedStocks:stocks}});
    expect(result.error).toBeNull();
  };
  const incorrect=await buy('Wrong package fixture',1000,396,true);
  await updateProductSize(750);
  const genuine=await buy('Other package fixture',750,600,false);
  await updateProductSize(500);
  const originals=await items(households,'purchase');
  const stock=await items(households,'stock'),logs=await items(households,'log');
  await signIn(page,a);
  await nav(page,'Angebote');
  await page.locator('.ux07-product-list').getByRole('button',{name:new RegExp(name,'u')}).click();
  const detail=page.getByRole('region',{name:'Details: '+name});
  const open=button(detail,'Packungsgrößen früherer Einkäufe korrigieren');
  const form=page.getByRole('form',{name:'Packungsgrößen früherer Einkäufe korrigieren'});
  const selected=form.locator('.purchase-package-correction-row').filter({hasText:'Wrong package fixture'});
  const save=button(form,'Ausgewählte Kaufzeilen korrigieren');
  await open.click();
  await expect(form.getByRole('checkbox')).toHaveCount(2);
  await expect(save).toBeDisabled();
  await selected.getByRole('checkbox').check();
  await label(selected,'Korrigierte Packungsgröße').fill('500');
  await expect(selected.getByText(/1,98/u)).toBeVisible();
  await button(form,'Abbrechen').click();
  expect(await items(households,'purchase')).toEqual(originals);
  await button(detail,'Bearbeiten').click();
  const editName=label(page,'Name');
  const editSize=label(page,'Packungsgröße');
  await editName.fill('Fixture unsaved edit');
  await editSize.fill('620');
  const changeHistory=button(page,'Kaufhistorie ändern');
  await changeHistory.click();
  await expect(form.getByRole('checkbox')).toHaveCount(2);
  await expect(save).toBeDisabled();
  await selected.getByRole('checkbox').check();
  await expect(label(selected,'Korrigierte Packungsgröße')).toHaveValue('500');
  await expect(selected.getByText(/1,98/u)).toBeVisible();
  await button(form,'Abbrechen').click();
  await expect(editName).toHaveValue('Fixture unsaved edit');
  await expect(editSize).toHaveValue('620');
  expect(await items(households,'purchase')).toEqual(originals);
  await changeHistory.click();
  await selected.getByRole('checkbox').check();
  await expect(label(selected,'Korrigierte Packungsgröße')).toHaveValue('500');
  await save.click();
  await persisted(households,'purchase',row=>row.id===incorrect && row.lines[0].packSize===500);
  await expect(form).toHaveCount(0,{timeout:15000});
  await expect(editName).toHaveValue('Fixture unsaved edit');
  await expect(editSize).toHaveValue('620');
  expect((await items(households,'product')).find(row=>row.id===id)).toMatchObject({name,packSize:500,packUnit:'ml'});
  await button(page,'Abbrechen').click();
  const after=await items(households,'purchase');
  expect(after.find(row=>row.id===incorrect)).toEqual({...originals.find(row=>row.id===incorrect),
    lines:[{...originals.find(row=>row.id===incorrect).lines[0],packSize:500}]});
  expect(after.find(row=>row.id===genuine)).toEqual(originals.find(row=>row.id===genuine));
  expect(await items(households,'stock')).toEqual(stock);
  expect(await items(households,'log')).toEqual(logs);
  await page.reload();
  await nav(page,'Angebote');
  await page.locator('.ux07-product-list').getByRole('button',{name:new RegExp(name,'u')}).click();
  await open.click();
  await expect(selected.getByText(/500 ml/u)).toBeVisible();
});
