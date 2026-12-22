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
