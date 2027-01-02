import { test, expect } from './local-fixtures.js';

const key = 'vorratsmanager:v2:demo';
const readDemo = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

test('Purchases is immediate; Analysis retains calculations, entry controls and draft without writes', async ({ page }, testInfo) => {
  const desktop = testInfo.project.name === 'chromium-desktop';
  await page.setViewportSize(desktop ? { width: 1440, height: 900 } : { width: 393, height: 852 });
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.evaluate(key => {
    const now = new Date();
    const date = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    localStorage.setItem(key, JSON.stringify({
      stock: [], freezerMeals: [], catalog: [], shopping: [], freezerLog: [],
      purchases: [
        { id: 'p1', date, shop: 'Rewe', name: 'Fictional purchase A', qty: 2, price: 15, saving: 1 },
        { id: 'p2', date, shop: 'Lidl', name: 'Fictional purchase B', qty: 1, price: 10, saving: 0 }
      ]
    }));
  }, key);
  await page.reload();
  const nav = page.getByRole('navigation');
  if (!await button(nav, 'Ausgaben').isVisible()) await button(nav, 'Mehr').click();
  await button(nav, 'Ausgaben').click();
  await expect(button(page, 'Einkäufe')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ux07-purchase-overview')).toContainText(/40,00\s*€/u);
  const purchases = page.getByRole('region', { name: 'Einkäufe', exact: true });
  const history = purchases.getByRole('table', { name: 'Erfasste Einkäufe' });
  await expect(history.getByText('Fictional purchase B')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ausgaben im Zeitverlauf' })).toHaveCount(0);
  const historyRect = await history.boundingBox();
  expect(historyRect.y).toBeLessThan(desktop ? 480 : 650);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(desktop ? 1440 : 393);
  const before = await readDemo(page);
  await purchases.getByRole('combobox', { name: 'Markt', exact: true }).selectOption('Lidl');
  await expect(history.getByText(/Fictional purchase A/u)).toHaveCount(0);
  await button(page, 'Einkauf erfassen').click();
  await page.getByLabel('Betrag (€)', { exact: true }).fill('12,34');
  await button(page, 'Analyse').click();
  await expect(button(page, 'Analyse')).toHaveAttribute('aria-pressed', 'true');
  await expect(history).toHaveCount(0);
  const analysis = page.getByRole('region', { name: 'Analyse', exact: true });
  await expect(analysis.getByRole('heading', { name: 'Ausgaben im Zeitverlauf' })).toBeVisible();
  await expect(analysis.locator('.ux07-savings')).toContainText(/1,00\s*€/u);
  await expect(page.getByLabel('Betrag (€)', { exact: true })).toHaveValue('12,34');
  await button(page, 'Kassenbon scannen').click();
  const capture = page.getByRole('dialog', { name: 'Kassenbon scannen' });
  await expect(capture).toBeVisible();
  await button(capture, 'Abbrechen').click();
  await expect(capture).toHaveCount(0);
  await button(page, 'Einkäufe').click();
  await expect(purchases.getByRole('combobox', { name: 'Markt', exact: true })).toHaveValue('Lidl');
  await expect(page.getByLabel('Betrag (€)', { exact: true })).toHaveValue('12,34');
  expect(await readDemo(page)).toEqual(before);
});
