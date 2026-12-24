import { test, expect } from './local-fixtures.js';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const kitchen = page => page.getByRole('region', { name: 'Meine Küche – Wandansicht' });

async function openKitchen(page) {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Hauptnavigation' })
    .getByRole('button', { name: 'Vorrat', exact: true }).click();
  await button(page, 'Meine Küche').click();
  await expect(kitchen(page)).toBeVisible();
}

for (const viewport of [{ width: 1280, height: 720 }, { width: 1893, height: 881 }]) {
  test(`desktop kitchen fits the complete wall alongside cupboards at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'Desktop viewport contract');
    await page.setViewportSize(viewport);
    await openKitchen(page);

    const wall = kitchen(page).locator('.kitchen-elevation-stage');
    const cupboard = kitchen(page).getByRole('button', { name: /^Küchenwand 1 – Unterschrank:.*Liste/ });
    const mapCupboard = kitchen(page).getByRole('button', { name: /^Küchenwand 1 – Unterschrank:.*Plan/ });
    await expect(wall).toBeVisible();
    await expect(cupboard).toBeVisible();
    await expect(button(page, 'Barcode scannen')).toBeHidden();
    await expect(button(page, 'Manuell hinzufügen')).toBeHidden();
    const kitchenTab = await button(page, 'Meine Küche').boundingBox();
    const stockTab = await button(page, 'Bestand').boundingBox();
    expect(Math.abs(kitchenTab.y - stockTab.y)).toBeLessThan(8);
    const wallSelector = await button(page, 'Küchenwand 1').boundingBox();
    const edit = await button(page, 'Küchenlayout bearbeiten').boundingBox();
    expect(Math.abs(wallSelector.y - edit.y)).toBeLessThan(8);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const wallRect = await wall.boundingBox();
    const cupboardRect = await cupboard.boundingBox();
    expect(wallRect.y).toBeGreaterThanOrEqual(0);
    expect(wallRect.y + wallRect.height).toBeLessThanOrEqual(viewport.height);
    expect(cupboardRect.x).toBeGreaterThanOrEqual(wallRect.x + wallRect.width);
    expect(cupboardRect.y).toBeLessThan(wallRect.y + wallRect.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);

    await cupboard.click();
    await expect(mapCupboard).toHaveAttribute('aria-pressed', 'true');
    await expect(cupboard).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Küchenwand 2').click();
    await expect(kitchen(page).getByRole('button', { name: /^Küchenwand 2 – Hochschrank:.*Liste/ })).toBeVisible();
    const secondWall = await wall.boundingBox();
    expect(secondWall.y + secondWall.height).toBeLessThanOrEqual(viewport.height);
    await button(page, 'Bestand').click();
    await expect(kitchen(page)).toBeHidden();
    await expect(button(page, 'Barcode scannen')).toBeVisible();
    await expect(button(page, 'Manuell hinzufügen')).toBeVisible();
  });
}

test('mobile keeps the existing kitchen disclosure and wall selection', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-mobile', 'Mobile layout contract');
  await openKitchen(page);
  const wall = kitchen(page).locator('.kitchen-elevation-stage');
  const disclosure = kitchen(page).locator('details.kitchen-furniture-alternative');
  await expect(wall).toBeVisible();
  await expect(disclosure).not.toHaveAttribute('open', '');
  await disclosure.locator('summary').click();
  await expect(kitchen(page).getByRole('button', { name: /^Küchenwand 1 – Unterschrank:.*Liste/ })).toBeVisible();
  const viewport = page.viewportSize();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  await button(page, 'Küchenwand 2').click();
  await expect(kitchen(page).getByRole('button', { name: /^Küchenwand 2 – Hochschrank:.*Plan/ })).toBeVisible();
});


test('mapped cupboard shows the existing stock cards below the plan without an inner product scroll', async ({ page }, testInfo) => {
  const mobile = testInfo.project.name === 'chromium-mobile';
  await page.setViewportSize(mobile ? { width: 360, height: 800 } : { width: 1280, height: 720 });
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('button', { name: 'Vorrat', exact: true }).click();
  await page.evaluate(() => {
    const key = 'vorratsmanager:v2:demo';
    const data = JSON.parse(localStorage.getItem(key));
    const first = data.categories.find(row => row.name === 'Schrank 1');
    const second = data.categories.find(row => row.name === 'Schrank 2');
    data.stock = [
      { id: 'fixture-rice', name: 'Fictional rice', location: first.name, closed: 3, opened: 1, unit: 'Packungen' },
      { id: 'fixture-pasta', name: 'Fictional pasta', location: first.name, closed: 2, opened: 0, unit: 'Packungen' },
      { id: 'fixture-oats', name: 'Fictional oats', location: second.name, closed: 1, opened: 0, unit: 'Packungen' }
    ];
    data.kitchenLayouts = [{ id: 'kitchen-layout:household', walls: [{
      id: 'fixture-wall', name: 'Fixture wall', width: 16, height: 10, furniture: [
        { id: 'fixture-cabinet-a', name: 'First cupboard', type: 'lower-cabinet', color: '#AABBCC', x: 1, y: 1, width: 6, height: 6, locationId: first.id },
        { id: 'fixture-cabinet-b', name: 'Second cupboard', type: 'lower-cabinet', color: '#E3D4B9', x: 8, y: 1, width: 6, height: 6, locationId: second.id }
      ]
    }] }];
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.reload();
  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('button', { name: 'Vorrat', exact: true }).click();
  await button(page, 'Meine Küche').click();
  const before = await page.evaluate(() => localStorage.getItem('vorratsmanager:v2:demo'));
  const first = kitchen(page).getByRole('button', { name: /^Fixture wall – First cupboard:.*Plan/ });
  const second = kitchen(page).getByRole('button', { name: /^Fixture wall – Second cupboard:.*Plan/ });
  const results = kitchen(page).getByRole('region', { name: 'Produkte unter dem Küchenplan' });
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(first).toHaveAttribute('aria-controls', await results.getAttribute('id'));
  const products = results.locator('.inventory-product');
  await expect(products).toHaveCount(2);
  await expect(results.getByText('Fictional rice', { exact: true })).toBeVisible();
  await expect(results.getByText('Fictional pasta', { exact: true })).toBeVisible();
  await expect(results.getByText('Fictional oats', { exact: true })).toHaveCount(0);
  const planRect = await kitchen(page).locator('.kitchen-elevation-stage').boundingBox();
  const resultsRect = await results.boundingBox();
  expect(resultsRect.y).toBeGreaterThanOrEqual(planRect.y + planRect.height);
  if (!mobile) {
    const panel = kitchen(page).getByRole('region', { name: 'Schränke', exact: true });
    const panelRect = await panel.boundingBox();
    await expect(panel.locator('.inventory-product')).toHaveCount(0);
    expect(resultsRect.y).toBeGreaterThanOrEqual(panelRect.y + panelRect.height);
    expect(resultsRect.width).toBeGreaterThan(panelRect.width);
    const a = await products.nth(0).boundingBox();
    const b = await products.nth(1).boundingBox();
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(2);
    expect(a.x).not.toBe(b.x);
  } else {
    const a = await products.nth(0).boundingBox();
    const b = await products.nth(1).boundingBox();
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(2);
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
  }
  await second.click();
  await expect(results.locator('.inventory-product')).toHaveCount(1);
  await expect(results.getByText('Fictional oats', { exact: true })).toBeVisible();
  await expect(results.getByText('Fictional rice', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  expect(await page.evaluate(() => localStorage.getItem('vorratsmanager:v2:demo'))).toBe(before);
});
