import { test, expect } from './local-fixtures.js';

const demoKey = 'vorratsmanager:v2:demo';
const fictionalStock = {
  id: 'e2e-stock-1', name: 'Fictional browser rice', location: 'Schrank 1',
  unit: 'Packungen', closed: 2, opened: 0
};
const readDemo = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), demoKey);
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function openKitchen(page) {
  await page.getByRole('navigation', { name: 'Hauptnavigation' })
    .getByRole('button', { name: 'Vorrat', exact: true }).click();
  await button(page, 'Meine Küche').click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  // The actual demo dataset starts with an empty pantry. Wait for initialization
  // before seeding one fictional product into this isolated browser context.
  await expect.poll(async () => (await readDemo(page))?.catalog?.length ?? 0).toBeGreaterThan(0);
  const demo = await readDemo(page);
  expect(demo.stock).toEqual([]);
  await page.evaluate(({ key, stock }) => {
    const data = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ ...data, stock: [stock] }));
  }, { key: demoKey, stock: fictionalStock });
  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo(page))?.stock).toEqual([expect.objectContaining(fictionalStock)]);
});

test('opens an empty kitchen draft and cancels without changing demo inventory', async ({ page }) => {
  const before = await readDemo(page);
  await openKitchen(page);
  await button(page, 'Küchenlayout bearbeiten').click();
  await expect(button(page, 'Küchenwand 1')).toHaveAttribute('aria-pressed', 'true');
  const catalog = page.getByRole('region', { name: 'Möbel hinzufügen' });
  await expect(catalog.getByRole('button')).toHaveCount(13);
  await expect(catalog.getByRole('button', { name: 'Obstschale hinzufügen', exact: true })).toBeVisible();
  await expect(catalog.getByRole('button', { name: 'Aufbewahrungsobjekt hinzufügen', exact: true })).toBeVisible();
  await catalog.getByRole('button', { name: 'Unterschrank hinzufügen', exact: true }).click();
  await expect(button(page, 'Küchenwand 1 – Unterschrank bearbeiten')).toBeVisible();
  await button(page, 'Abbrechen').click();
  await expect(page.getByText(/Beispielansicht/)).toBeVisible();
  expect(await readDemo(page)).toEqual(before);
});

test('saves a kitchen wall and restores it after reloading the browser', async ({ page }) => {
  const before = await readDemo(page);
  await openKitchen(page);
  await button(page, 'Küchenlayout bearbeiten').click();
  await button(page, 'Wand bearbeiten').click();
  await page.getByLabel('Name', { exact: true }).fill('Fictional browser wall');
  await button(page, 'Wand übernehmen').click();
  await button(page, 'Unterschrank hinzufügen').click();
  await button(page, 'Küchenlayout speichern').click();
  await expect(button(page, 'Fictional browser wall')).toBeVisible();
  const after = await readDemo(page);
  expect(after.kitchenLayouts).toHaveLength(1);
  const cupboard = after.kitchenLayouts[0].walls[0].furniture[0];
  expect(cupboard.locationId).toMatch(/^loc-.+/);
  expect(after.kitchenLayouts[0].walls).toEqual([expect.objectContaining({
    name: 'Fictional browser wall', width: 24, height: 14,
    furniture: [expect.objectContaining({ type: 'lower-cabinet', locationId: cupboard.locationId })]
  })]);
  expect(after.categories).toEqual([...before.categories, expect.objectContaining({
    id: cupboard.locationId, name: 'Fictional browser wall – Unterschrank',
    autoKitchen: { itemId: cupboard.id, name: 'Fictional browser wall – Unterschrank' }
  })]);
  expect({ ...after, kitchenLayouts: before.kitchenLayouts, categories: before.categories }).toEqual(before);
  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await openKitchen(page);
  await expect(button(page, 'Fictional browser wall')).toBeVisible();
  const restored = await readDemo(page);
  expect(restored.kitchenLayouts).toEqual(after.kitchenLayouts);
  expect(restored.categories).toEqual(after.categories);
});
