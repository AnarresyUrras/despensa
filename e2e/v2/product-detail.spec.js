import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const button = (root, name) => root.getByRole('button', { name, exact: true });

test('canonical product detail from kitchen shows all placements and usual price; safe contextual edits do not change stock or history', async ({ page, ownerHousehold: { a, shared } }) => {
  async function rpc(action, payload, id = randomUUID()) {
    const result = await a.client.rpc(action, { p_household_id: shared.id, p_operation_id: id, p_payload: payload });
    expect(result.error, action).toBeNull();
    return result.data;
  }
  async function rows(kind) {
    const { data, error } = await a.client.from('household_items').select('data').eq('household_id', shared.id).eq('kind', kind);
    expect(error).toBeNull();
    return data.map(row => row.data).sort((x, y) => x.id.localeCompare(y.id));
  }
  const firstOp = randomUUID(), secondOp = randomUUID();
  await rpc('manage_normalized_pantry_location', { mode: 'create', name: 'Fixture canonical cabinet' }, firstOp);
  await rpc('manage_normalized_pantry_location', { mode: 'create', name: 'Fixture alternate shelf' }, secondOp);
  const first = 'loc-' + firstOp, second = 'loc-' + secondOp;
  const name = 'Fixture contextual rice';
  const created = await rpc('create_normalized_manual_stock', { name, ean: '', locationId: first, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 500, packUnit: 'g', closed: 3, opened: 1,
    openedRemaining: null, remainingEstimated: false, min: 6, expiry: '' });
  const product = (await rows('product')).find(row => row.id === created.productId);
  await rpc('create_existing_normalized_stock', { productId: product.id, locationId: second, stockUnit: 'packages', packSize: 500, packUnit: 'g',
    closed: 2, opened: 0, openedRemaining: null, remainingEstimated: false, min: 0, expiry: '' });
  await rpc('mutate_normalized_catalog_offer', { id: product.id, expectedProduct: product, expectedOffer: null, product,
    offer: { usualCents: 200, usualRetailer: 'Rewe', targetCents: 150, observations: [] } });
  await rpc('save_normalized_kitchen_layout_with_locations', { expected: null, next: { id: 'kitchen-layout:household', walls: [
    { id: 'kitchen-wall:' + randomUUID(), name: 'Fixture detail wall', width: 12, height: 8, furniture: [
      { id: 'kitchen-furniture:' + randomUUID(), name: 'Fixture cupboard', type: 'lower-cabinet', x: 0, y: 1, width: 5, height: 4, color: '#F1E9D7', locationId: first }
    ] }]
  }, autoLocations: [] });
  const beforeStock = await rows('stock'), beforePurchases = await rows('purchase'), beforeLog = await rows('log');
  await signIn(page, a);
  await nav(page, 'Vorrat');
  await button(page, 'Meine Küche').click();
  const cabinet = page.getByRole('button', { name: /^Fixture detail wall – Fixture cupboard:.*Plan/ });
  await cabinet.click();
  const kitchen = page.getByRole('region', { name: 'Produkte der Küche' });
  const disclosure = button(kitchen, 'Produkt ein- oder ausklappen: ' + name);
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  await expect(button(kitchen, 'Details: ' + name)).toHaveCount(0);
  const search = kitchen.getByRole('searchbox', { name: 'In diesem Möbel suchen…' });
  await search.fill('does not match');
  await expect(disclosure).toHaveCount(0);
  await search.fill('CONTEXTUAL RICE');
  await expect(disclosure).toBeVisible();
  await expect(cabinet).toHaveAttribute('aria-pressed', 'true');
  expect(await rows('stock')).toEqual(beforeStock);
  await disclosure.click();
  const opener = button(kitchen, 'Details: ' + name);
  await opener.click();
  const detail = page.getByRole('dialog', { name, exact: true });
  await expect(detail.getByText('Fixture detail wall – Fixture cupboard', { exact: true })).toBeVisible();
  await expect(detail.getByText('Fixture alternate shelf', { exact: true })).toBeVisible();
  await expect(detail.getByText('Mindestbestand: 6', { exact: true })).toBeVisible();
  await expect(detail.getByText('Üblicher Supermarkt: Rewe', { exact: true })).toBeVisible();
  await expect(detail.getByText(/Grundpreis üblich:.*4,00.*kg/)).toBeVisible();
  // Shared B1 safe editor is injected by App in the combined release branch.
  const edit = button(detail, 'Preisdaten ergänzen: ' + name);
  await edit.click();
  await expect(detail.getByLabel('Packungsgröße')).toHaveCount(0);
  await detail.getByLabel('Üblicher Preis (€)', { exact: true }).fill('2.50');
  await detail.getByRole('combobox', { name: 'Supermarkt des üblichen Preises', exact: true }).selectOption('Lidl');
  await detail.getByLabel('Durchschnittsgewicht pro Stück (g)', { exact: true }).fill('20');
  await button(detail, 'Speichern').click();
  await expect(detail.getByText(/Grundpreis üblich:.*5,00.*kg/)).toBeVisible({ timeout: 15_000 });
  await expect(detail.getByText('Üblicher Supermarkt: Lidl', { exact: true })).toBeVisible();
  await expect(detail.getByText(/Durchschnittsgewicht: 20 g/)).toBeVisible();
  expect(await rows('stock')).toEqual(beforeStock);
  expect(await rows('purchase')).toEqual(beforePurchases);
  expect(await rows('log')).toEqual(beforeLog);
  await expect.poll(async () => {
    const { data, error } = await a.client.from('normalized_catalog_offers').select('data').eq('household_id', shared.id).eq('product_id', product.id).maybeSingle();
    expect(error).toBeNull();
    return data?.data;
  }).toEqual({ usualCents: 250, usualRetailer: 'Lidl', targetCents: 150, observations: [] });
  await expect.poll(async () => (await rows('product')).find(row => row.id === product.id)?.averageItemGrams).toBe(20);
  await button(detail, 'Schließen').click();
  await expect(opener).toBeFocused();
  await expect(cabinet).toHaveAttribute('aria-pressed', 'true');
  await nav(page, 'Angebote');
  const offer = page.getByRole('region', { name: 'Details: ' + name, exact: true });
  await expect(offer.getByText(/Grundpreis üblich:.*5,00.*kg/)).toBeVisible();
  await expect(offer.getByText('Fixture alternate shelf', { exact: true })).toBeVisible();
  await expect(offer.getByText('Üblicher Supermarkt: Lidl', { exact: true })).toBeVisible();
});
