import { test, expect } from '@playwright/test';

test('loads the branded fonts from the application origin without contacting a font provider', async ({ page }) => {
  const external = [];
  page.on('request', request => {
    if (/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//u.test(request.url())) external.push(request.url());
  });
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//u, route => route.abort());
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  const fonts = await page.evaluate(async () => {
    const [body, heading] = await Promise.all([
      document.fonts.load('400 16px "DM Sans"', 'España, Küche, €'),
      document.fonts.load('800 24px Manrope', 'España, Küche, €')
    ]);
    return [body.map(font => font.status), heading.map(font => font.status)];
  });
  expect(external).toEqual([]);
  expect(fonts).toEqual([['loaded'], ['loaded']]);
  for (const [file, type] of [['dm-sans-variable.ttf', 'font/ttf'], ['manrope-variable.ttf', 'font/ttf']]) {
    const result = await page.request.get(`/fonts/${file}`);
    expect(result.ok()).toBe(true);
    expect(result.headers()['content-type']).toContain(type);
  }
});
