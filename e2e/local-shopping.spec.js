import { revealCompleted } from './shopping-disclosure.mjs';
import { test, expect } from './local-fixtures.js';

const demoKey = 'vorratsmanager:v2:demo';
const stockId = 'e2e-shopping-stock';
const productId = 'e2e-shopping-catalog';
const productName = 'Fictional browser pasta';
const requirementId = 'auto:' + stockId;
const readDemo = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), demoKey);
const button = (root, name) => root.getByRole('button', { name, exact: true });

const fixture = {
  stock: [{
    id: stockId, productId, name: productName, location: 'Schrank 1',
    unit: 'Packungen', closed: 1, opened: 0, min: 3,
    packSize: 500, packUnit: 'g'
  }],
  catalog: [{
    id: productId, name: productName, defaultLocation: 'Schrank 1',
    packSize: 500, unit: 'g', usualPrice: 2.5, targetPrice: 2,
    bestPrice: 1.5, priceHistory: [{ shop: 'Rewe', date: '2026-01-01', price: 1.5, size: 500 }]
  }],
  freezerMeals: [], freezerLayouts: [], freezerLog: [],
  shopping: [], plan: [], purchases: [], cooks: [], kitchenLayouts: []
};

async function navigate(page, destination) {
  const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
  const target = button(nav, destination);
  // Secondary destinations are in the More menu on mobile.
  if (!await target.isVisible()) await button(nav, 'Mehr').click();
  await target.click();
}

async function assertStock(page, closed) {
  await expect.poll(async () => (await readDemo(page)).stock).toEqual([
    expect.objectContaining({ id: stockId, productId, name: productName, closed, opened: 0, min: 3 })
  ]);
}

async function assertPurchaseMovement(page, note) {
  await expect.poll(async () => (await readDemo(page)).freezerLog).toEqual([
    expect.objectContaining({
      name: productName, scope: 'stock', type: 'in', qty: 2,
      count: 1, unit: 'Packungen', note
    })
  ]);
}

async function respondToQuantityPrompt(page, trigger, quantity) {
  const handled = page.waitForEvent('dialog').then(async dialog => {
    const type = dialog.type();
    const message = dialog.message();
    // Always release the native dialog before asserting its content.
    if (quantity === null) await dialog.dismiss();
    else await dialog.accept(quantity);
    expect(type).toBe('prompt');
    expect(message).toContain(productName);
    expect(message).toContain('Rewe');
  });
  await Promise.all([handled, trigger.click()]);
}

async function assertExpense(page) {
  await navigate(page, 'Ausgaben');
  const history = page.getByRole('table', { name: 'Erfasste Einkäufe', exact: true });
  const row = history.getByRole('row').filter({ hasText: productName });
  await expect(row).toHaveCount(1);
  await expect(row).toBeVisible();
  await expect(row).toContainText('Rewe');
  await expect(row).toContainText('3,00');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo(page)) !== null).toBe(true);
  // Seed the fictional catalog and stock only once in the isolated context.
  await page.evaluate(({ key, data }) => localStorage.setItem(key, JSON.stringify(data)),
    { key: demoKey, data: fixture });
  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await assertStock(page, 1);
  await expect.poll(async () => (await readDemo(page)).shopping).toEqual([
    expect.objectContaining({ id: requirementId, stockId, qty: 2, done: false, auto: true })
  ]);
});

test('cancels a catalog purchase, then registers one expense and reconciles the stock requirement', async ({ page }) => {
  await navigate(page, 'Einkaufsliste');
  await expect(button(page, productName + ' abhaken')).toBeVisible();
  await navigate(page, 'Angebote');
  const detail = page.getByRole('region', { name: 'Details: ' + productName, exact: true });
  const buy = button(detail, 'Gekauft: Rewe');
  await expect(buy).toBeEnabled();
  const before = await readDemo(page);

  await respondToQuantityPrompt(page, buy, null);
  expect(await readDemo(page)).toEqual(before);

  await respondToQuantityPrompt(page, buy, '2');
  await assertStock(page, 3);
  await expect.poll(async () => (await readDemo(page)).purchases).toEqual([
    expect.objectContaining({
      productId, name: productName, shop: 'Rewe', qty: 2,
      price: 1.5, usual: 2.5, saving: 2
    })
  ]);
  await assertPurchaseMovement(page, 'Eingekauft bei Rewe');
  await expect.poll(async () => (await readDemo(page)).shopping).toEqual([]);
  await expect(detail.getByText('500 g · Vorrat: 3', { exact: true })).toBeVisible();

  await navigate(page, 'Einkaufsliste');
  await expect(page.getByText('Keine offenen Produkte.', { exact: true })).toBeVisible();
  await expect(button(page, productName + ' abhaken')).toHaveCount(0);
  await assertExpense(page);
  const completed = await readDemo(page);

  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await assertExpense(page);
  await assertStock(page, 3);
  const restored = await readDemo(page);
  expect(restored.purchases).toEqual(completed.purchases);
  expect(restored.freezerLog).toEqual(completed.freezerLog);
  expect(restored.shopping).toEqual([]);
});

test('checking a shopping item does not change stock and confirming the purchase adds it only once', async ({ page }) => {
  await navigate(page, 'Einkaufsliste');
  const check = button(page, productName + ' abhaken');
  await expect(check).toHaveAttribute('aria-pressed', 'false');
  await check.click();
  await revealCompleted(page);
  const checked = button(page, productName + ' abhaken aufheben');
  await expect(checked).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Kauf noch nicht bestätigt.', { exact: true })).toBeVisible();
  await assertStock(page, 1);
  await expect.poll(async () => (await readDemo(page)).shopping).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: requirementId, stockId, qty: 2, done: false }),
      expect.objectContaining({ id: 'check:' + requirementId, checkedFor: requirementId, qty: 2 })
    ])
  );
  expect((await readDemo(page)).freezerLog).toEqual([]);
  expect((await readDemo(page)).purchases).toEqual([]);

  await button(page, 'Kauf erfassen').click();
  const review = page.getByRole('form', { name: 'Manuellen Einkauf erfassen' });
  await expect(review).toBeVisible();
  await review.getByLabel('Gekaufte Einheiten (Packungen)').fill('2');
  await button(review, 'Abbrechen').click();
  await assertStock(page, 1);
  expect((await readDemo(page)).freezerLog).toEqual([]);

  await button(page, 'Kauf erfassen').click();
  await review.getByLabel('Gekaufte Einheiten (Packungen)').fill('2');
  await button(review, 'Einkauf bestätigen').click();
  await assertStock(page, 3);
  await assertPurchaseMovement(page, 'Eingekauft (Einkaufsliste)');
  await expect.poll(async () => (await readDemo(page)).shopping).toEqual([]);
  await expect(button(page, 'Kauf erfassen')).toHaveCount(0);
  expect((await readDemo(page)).purchases).toEqual([]);
  const completed = await readDemo(page);

  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await navigate(page, 'Einkaufsliste');
  await expect(button(page, 'Kauf erfassen')).toHaveCount(0);
  await assertStock(page, 3);
  const restored = await readDemo(page);
  expect(restored.shopping).toEqual(completed.shopping);
  expect(restored.freezerLog).toEqual(completed.freezerLog);
  expect(restored.purchases).toEqual([]);
});

test('checking and unchecking distant shopping groups preserves the current viewport', async ({ page }) => {
  const shopping = Array.from({ length: 60 }, (_, index) => ({
    id: 'scroll-fixture-' + index, name: 'Fictional scroll item ' + String(index).padStart(2, '0'),
    qty: 1, done: index >= 30
  }));
  await page.evaluate(({ key, shopping }) => {
    const data = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ ...data, shopping }));
  }, { key: demoKey, shopping });
  await page.reload();
  await navigate(page, 'Einkaufsliste');

  const target = button(page, 'Fictional scroll item 02 abhaken');
  const next = button(page, 'Fictional scroll item 03 abhaken');
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport();
  const before = await page.evaluate(() => window.scrollY);
  await target.click();
  const checked = button(page, 'Fictional scroll item 02 abhaken aufheben');
  await expect(checked).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Erledigt 31' })).toHaveAttribute('aria-expanded', 'false');
  await expect(next).toBeFocused();
  await expect(next).toBeInViewport();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(before + 160);
  const scanner = button(page, 'Kassenbon scannen');
  await expect(scanner).toBeInViewport();
  await expect(scanner).toHaveCount(1);
  expect(await next.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  })).toBe(true);
  const entry = await page.locator('.shopping-receipt-entry').boundingBox();
  const header = await page.getByRole('banner').boundingBox();
  expect(entry.y).toBeGreaterThanOrEqual(Math.max(0, header.y + header.height) - 1);
  expect(entry.height).toBeLessThan(112);
  const beforeCapture = await readDemo(page);
  await scanner.click();
  const capture = page.getByRole('dialog', { name: 'Kassenbon scannen', exact: true });
  await expect(capture).toBeVisible();
  await expect(capture.getByLabel('Kassenbon aus Galerie auswählen')).toHaveCount(1);
  await expect(capture.getByLabel('PDF-Rechnung importieren')).toHaveCount(0);
  await button(capture, 'Abbrechen').click();
  await expect(capture).toHaveCount(0);
  expect(await readDemo(page)).toEqual(beforeCapture);
  await revealCompleted(page);
  await expect(checked).toHaveAttribute('aria-pressed', 'true');
  await checked.scrollIntoViewIfNeeded();
  await expect(checked).toBeInViewport();
  const completedPosition = await page.evaluate(() => window.scrollY);
  expect(completedPosition).toBeGreaterThan(before + 500);
  await checked.click();
  await expect(target).toHaveAttribute('aria-pressed', 'false');
  await expect(target).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(completedPosition - 160);
  await assertStock(page, 1);
  expect((await readDemo(page)).purchases).toEqual([]);
});
