import { test, expect } from './local-fixtures.js';

const navigation = page => page.getByRole('navigation', { name: 'Hauptnavigation' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const desktopViewport = { width: 1893, height: 881 };
const noHorizontalOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function open(page) {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
}

async function navigate(page, label) {
  await button(navigation(page), label).click();
}

test('wide overview shares the pantry content edges', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Wide desktop alignment');
  await page.setViewportSize(desktopViewport);
  await open(page);
  const overview = page.locator('.dashboard-page');
  await expect(overview).toBeVisible();
  const overviewRect = await overview.boundingBox();
  await navigate(page, 'Vorrat');
  const pantry = page.locator('.inventory-workspace');
  await expect(pantry).toBeVisible();
  const pantryRect = await pantry.boundingBox();
  expect(Math.abs(overviewRect.x - pantryRect.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(overviewRect.width - pantryRect.width)).toBeLessThanOrEqual(1);
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test('wide pantry groups entry actions alongside the filter row', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Wide pantry composition');
  await page.setViewportSize(desktopViewport);
  await open(page);
  await navigate(page, 'Vorrat');
  const actionCard = page.getByRole('region', { name: 'Produkt hinzufügen', exact: true });
  await expect(actionCard.getByRole('heading', { name: 'Produkt hinzufügen', exact: true })).toBeVisible();
  const scan = actionCard.getByRole('button', { name: 'Barcode scannen', exact: true });
  const manual = actionCard.getByRole('button', { name: 'Manuell hinzufügen', exact: true });
  const createLocation = button(page, 'Lagerort hinzufügen');
  const cardRect = await actionCard.boundingBox();
  const filtersRect = await page.locator('.inventory-search-filters').boundingBox();
  const locationsRect = await page.locator('.inventory-locations-grid').boundingBox();
  const locationActionRect = await createLocation.boundingBox();
  const scanRect = await scan.boundingBox();
  const manualRect = await manual.boundingBox();
  expect(Math.abs(cardRect.y - filtersRect.y)).toBeLessThanOrEqual(2);
  expect(cardRect.x).toBeGreaterThanOrEqual(filtersRect.x + filtersRect.width - 1);
  expect(cardRect.x).toBeGreaterThanOrEqual(locationsRect.x + locationsRect.width - 1);
  expect(manualRect.y).toBeGreaterThanOrEqual(scanRect.y + scanRect.height);
  expect(locationActionRect.y).toBeGreaterThanOrEqual(cardRect.y + cardRect.height);
  expect(await noHorizontalOverflow(page)).toBe(true);
  await manual.click();
  await expect(page.getByRole('heading', { name: 'Produkt manuell hinzufügen' })).toBeVisible();
  await button(page, 'Schließen').click();
  await expect(scan).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(scan).toBeVisible();
  await expect(manual).toBeVisible();
  await expect(createLocation).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test('desktop navigation has readable rows in expanded and collapsed modes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Desktop navigation dimensions');
  await page.setViewportSize(desktopViewport);
  await open(page);
  const pantry = button(navigation(page), 'Vorrat');
  const dimensions = () => pantry.evaluate(node => ({
    height: node.getBoundingClientRect().height,
    labelSize: parseFloat(getComputedStyle(node.querySelector('span')).fontSize),
    iconWidth: node.querySelector('svg').getBoundingClientRect().width
  }));
  const expanded = await dimensions();
  expect(expanded.height).toBeGreaterThanOrEqual(52);
  expect(expanded.labelSize).toBeGreaterThanOrEqual(16);
  expect(expanded.iconWidth).toBeGreaterThanOrEqual(20);
  await button(navigation(page), 'Navigation einklappen').click();
  await expect(pantry).toBeVisible();
  expect((await dimensions()).height).toBeGreaterThanOrEqual(52);
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test('desktop offers catalog and details share the same top edge', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Desktop offers alignment');
  await page.setViewportSize(desktopViewport);
  await open(page);
  await navigate(page, 'Angebote');
  const catalog = page.getByRole('region', { name: 'Produktkatalog' });
  const details = page.getByRole('region', { name: /^Details:/ });
  await expect(catalog).toBeVisible();
  await expect(details).toBeVisible();
  const left = await catalog.boundingBox();
  const right = await details.boundingBox();
  expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test('mobile keeps the existing pantry entry layout and bottom navigation', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-mobile', 'Mobile layout');
  await page.setViewportSize({ width: 393, height: 852 });
  await open(page);
  await navigate(page, 'Vorrat');
  const scan = button(page, 'Barcode scannen');
  const manual = button(page, 'Manuell hinzufügen');
  await expect(scan).toBeVisible();
  await expect(manual).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Produkt hinzufügen', exact: true })).toBeHidden();
  const scanRect = await scan.boundingBox();
  const manualRect = await manual.boundingBox();
  expect(Math.abs(scanRect.y - manualRect.y)).toBeLessThanOrEqual(2);
  expect(await navigation(page).evaluate(node => getComputedStyle(node).position)).toBe('fixed');
  expect(await noHorizontalOverflow(page)).toBe(true);
});
