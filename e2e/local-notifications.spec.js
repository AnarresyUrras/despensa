import { test, expect } from './local-fixtures.js';

const demoKey = 'vorratsmanager:v2:demo';
const nav = async (page, name) => {
  const button = page.getByRole('navigation').getByRole('button', { name, exact: true });
  if (!await button.isVisible()) await page.getByRole('button', { name: 'Mehr', exact: true }).click();
  await button.click();
};

test('notification center opens exact item, preserves personal snooze through reload and fits narrow viewport', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(key => Boolean(localStorage.getItem(key)), demoKey)).toBe(true);
  await page.evaluate(key => {
    const data = JSON.parse(localStorage.getItem(key));
    data.stock = [{ id: 'notice-exact', name: 'Fictional beans', location: 'Schrank 1', unit: 'Packungen', closed: 3, opened: 0, min: 0, expiry: '2020-01-01' }];
    localStorage.setItem(key, JSON.stringify(data));
  }, demoKey);
  await page.reload();
  await nav(page, 'Benachrichtigungen');
  const alert = page.locator('.notification-item').filter({ has: page.getByRole('heading', { name: 'Fictional beans' }) });
  await expect(alert).toHaveCount(1);
  await expect(alert.getByText(/keine Sicherheitsgarantie/u)).toBeVisible();
  await alert.getByRole('button', { name: 'Öffnen' }).click();
  await expect(page.locator('[data-notification-stock="notice-exact"]')).toBeVisible();
  await expect(page.locator('[data-notification-stock="notice-exact"]')).toBeFocused();
  await nav(page, 'Benachrichtigungen');
  await alert.getByRole('button', { name: '24 Stunden zurückstellen' }).click();
  await expect(alert).toHaveCount(0);
  await page.reload();
  await nav(page, 'Benachrichtigungen');
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('snoozed');
  await expect(alert).toHaveCount(1);
  await alert.getByRole('button', { name: 'Wieder anzeigen' }).click();
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('active');
  await expect(alert).toHaveCount(1);
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const original = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).stock, demoKey);
  expect(original).toMatchObject([{ id: 'notice-exact', closed: 3, expiry: '2020-01-01' }]);
});
