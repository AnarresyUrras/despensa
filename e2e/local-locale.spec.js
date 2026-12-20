import { test, expect } from './local-fixtures.js';

test.use({ locale: 'de-DE' });

test('unavailable locale choices do not change the document or demo data after reload', async ({ page }) => {
  const key = 'vorratsmanager:v2:demo';
  const readDemo = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo())?.catalog.length ?? 0).toBeGreaterThan(0);
  const before = await readDemo();
  await page.evaluate(() => localStorage.setItem('squiroo:locale:v1:guest', 'zz-ZZ'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  expect(await readDemo()).toEqual(before);
});
