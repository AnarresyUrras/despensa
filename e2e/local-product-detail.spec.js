import { test, expect } from './local-fixtures.js';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const readDemo = page => page.evaluate(() => JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')));
const name = 'Fixture contextual beans';

test('product name opens a compact exact-product detail from Mi cocina, then returns to the same selected cabinet', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(() => readDemo(page)).not.toBeNull();
  await page.evaluate(name => {
    const key = 'vorratsmanager:v2:demo';
    const data = JSON.parse(localStorage.getItem(key));
    const first = data.categories.find(row => row.name === 'Schrank 1');
    const second = data.categories.find(row => row.name === 'Schrank 2');
    const third = data.categories.find(row => row.name === 'Kühlschrank');
    data.catalog = [{ id: 'fixture-product', name, packSize: 400, unit: 'g', usualPrice: 2, usualRetailer: 'REWE', bestPrice: 1.5, targetPrice: 1.7,
      defaultLocation: first.name, priceHistory: [{ shop: 'REWE', date: '2026-01-03', price: 2, size: 400 }] },
    { id: 'fixture-other', name, packSize: 600, unit: 'g', usualPrice: 8, bestPrice: 8, targetPrice: 7, defaultLocation: third.name, priceHistory: [] }];
    data.stock = [{ id: 'fixture-stock-a', productId: 'fixture-product', name, location: first.name, closed: 3, opened: 1, unit: 'Dosen', min: 5 },
      { id: 'fixture-stock-b', productId: 'fixture-product', name, location: second.name, closed: 1, opened: 0, unit: 'Dosen' },
      { id: 'fixture-other-stock', productId: 'fixture-other', name, location: third.name, closed: 99, opened: 0, unit: 'Dosen' }];
    data.kitchenLayouts = [{ id: 'kitchen-layout:household', walls: [{ id: 'fixture-wall', name: 'Fixture wall', width: 16, height: 10, furniture: [
      { id: 'fixture-a', type: 'lower-cabinet', name: 'Cupboard A', x: 1, y: 1, width: 6, height: 6, color: '#AABBCC', locationId: first.id },
      { id: 'fixture-b', type: 'lower-cabinet', name: 'Cupboard B', x: 8, y: 1, width: 6, height: 6, color: '#E3D4B9', locationId: second.id }
    ] }] }];
    localStorage.setItem(key, JSON.stringify(data));
  }, name);
  await page.reload();
  await button(page.getByRole('navigation', { name: 'Hauptnavigation' }), 'Vorrat').click();
  await button(page, 'Meine Küche').click();
  const cabinet = page.getByRole('button', { name: /^Fixture wall – Cupboard A:.*Plan/ });
  await cabinet.click();
  const kitchen = page.getByRole('region', { name: 'Produkte der Küche' });
  const disclosure = button(kitchen, 'Produkt ein- oder ausklappen: ' + name);
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  await expect(button(kitchen, 'Details: ' + name)).toHaveCount(0);
  await disclosure.click();
  const opener = button(kitchen, 'Details: ' + name);
  await opener.scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => window.scrollY);
  const before = await readDemo(page);
  await opener.click();
  const detail = page.getByRole('dialog', { name, exact: true });
  await expect(detail).toBeVisible();
  await expect(detail.getByText('400 g', { exact: true })).toBeVisible();
  await expect(detail.getByText('Üblicher Supermarkt: REWE', { exact: true })).toBeVisible();
  await expect(detail.getByText(/Grundpreis üblich:.*5,00.*kg/)).toBeVisible();
  await expect(detail.getByText('Fixture wall – Cupboard A', { exact: true })).toBeVisible();
  await expect(detail.getByText('Fixture wall – Cupboard B', { exact: true })).toBeVisible();
  await expect(detail.getByText('Kühlschrank', { exact: true })).toHaveCount(0);
  await expect(detail.getByText('Mindestbestand: 5', { exact: true })).toBeVisible();
  await detail.getByText('Preisverlauf', { exact: true }).click();
  await expect(detail.getByText('REWE · 3.1.2026')).toBeVisible();
  expect(await detail.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await button(detail, 'Schließen').click();
  await expect(detail).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(cabinet).toHaveAttribute('aria-pressed', 'true');
  expect(Math.abs(await page.evaluate(() => window.scrollY) - scroll)).toBeLessThan(3);
  expect(await readDemo(page)).toEqual(before);
  await expect(button(kitchen, 'Geschlossene Packung verbrauchen: ' + name)).toBeEnabled();
});
