import { test, expect } from './local-fixtures.js';

const demoKey = 'vorratsmanager:v2:demo';
const productName = 'Fictional E2E lentils';
const locationName = 'Schrank 1';
const readDemo = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), demoKey);
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function openInventory(page) {
  await page.getByRole('navigation', { name: 'Hauptnavigation' })
    .getByRole('button', { name: 'Vorrat', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Vorrat', exact: true })).toBeVisible();
}

async function openLocation(page) {
  const toggle = button(page, `Lagerort ${locationName}`);
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return page.getByRole('region', { name: locationName, exact: true });
}

async function createProduct(page) {
  await button(page, 'Manuell hinzufügen').click();
  await page.getByLabel('Produkt', { exact: true }).fill(productName);
  await page.getByRole('combobox', { name: 'Kategorie', exact: true }).selectOption({ label: locationName });
  await page.getByLabel('Geschlossene Packungen', { exact: true }).fill('2');
  await page.getByLabel('Geöffnete Packungen', { exact: true }).fill('1');
  await page.getByRole('combobox', { name: 'Einheit', exact: true }).selectOption({ label: 'Packungen' });
  await button(page, 'Im Bestand speichern').click();
  await expect.poll(async () => (await readDemo(page)).stock).toEqual([
    expect.objectContaining({ name: productName, location: locationName, closed: 2, opened: 1, unit: 'Packungen' })
  ]);
  const [product] = (await readDemo(page)).stock;
  expect(product.id).toBeTruthy();
  return product.id;
}

async function expectStock(page, id, closed, opened) {
  await expect.poll(async () => (await readDemo(page)).stock).toEqual([
    expect.objectContaining({ id, name: productName, location: locationName, closed, opened })
  ]);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo(page))?.catalog?.length ?? 0).toBeGreaterThan(0);
  expect((await readDemo(page)).stock).toEqual([]);
  await openInventory(page);
});

test('creates and consumes pantry packages through the UI and retains the result after reload', async ({ page }) => {
  const id = await createProduct(page);
  const region = await openLocation(page);
  await expect(region.getByText(productName, { exact: true })).toBeVisible();
  const closed = button(region, `Geschlossene Packung verbrauchen: ${productName}`);
  const opened = button(region, `Geöffnete Packung verbrauchen: ${productName}`);
  await expect(closed).toBeEnabled();
  await expect(opened).toBeEnabled();
  await closed.click();
  await expectStock(page, id, 1, 1);
  await opened.click();
  await expectStock(page, id, 1, 0);
  await expect(opened).toBeDisabled();
  await expect(closed).toBeEnabled();
  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await openInventory(page);
  const restored = await openLocation(page);
  await expect(restored.getByText(productName, { exact: true })).toBeVisible();
  await expectStock(page, id, 1, 0);
  await expect(button(restored, `Geöffnete Packung verbrauchen: ${productName}`)).toBeDisabled();
  await expect(button(restored, `Geschlossene Packung verbrauchen: ${productName}`)).toBeEnabled();
});

test('cancels a pantry deletion without writes and deletes only after confirmation', async ({ page }) => {
  await createProduct(page);
  const region = await openLocation(page);
  const before = await readDemo(page);
  await button(region, `${productName} Aktionen`).click();
  page.once('dialog', dialog => dialog.dismiss());
  await button(region, `${productName} löschen`).click();
  await expect(region.getByText(productName, { exact: true })).toBeVisible();
  expect(await readDemo(page)).toEqual(before);
  await button(region, `${productName} Aktionen`).click();
  page.once('dialog', dialog => dialog.accept());
  await button(region, `${productName} löschen`).click();
  await expect.poll(async () => (await readDemo(page)).stock).toEqual([]);
  await expect(region.getByText(productName, { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await openInventory(page);
  await expect.poll(async () => (await readDemo(page))?.stock).toEqual([]);
  await expect(page.getByRole('button', { name: `${productName} Aktionen` })).toHaveCount(0);
});
