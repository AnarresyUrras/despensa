import { test, expect } from '@playwright/test';

test.describe('public product information without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('serves localized HTML and switches languages using ordinary links', async ({ page }) => {
    const response = await page.goto('/welcome/de.html');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/html');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wissen, was da ist. Besser planen.');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.getByRole('link', { name: 'Deutsch', exact: true })).toHaveAttribute('aria-current', 'page');
    await page.getByRole('link', { name: 'Español', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Saber qué tienes. Planificar mejor.');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await page.getByRole('link', { name: 'English', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Know what you have. Plan better.');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://www.squiroo.app/welcome/en.html');
    await expect(page.getByRole('article')).toHaveCount(4);
    await page.getByRole('link', { name: 'Open the app' }).first().click();
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex,follow');
    await expect(page.locator('link[rel=manifest]')).toHaveAttribute('href', '/manifest.webmanifest');
    await expect(page.getByRole('link', { name: 'About Squiroo' })).toBeVisible();
  });
});

test('retains the familiar root app entry and keeps the landing free of private client state', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.evaluate(() => localStorage.setItem('public-landing-regression', 'FICTIONAL_PRIVATE_SENTINEL'));
  const requests = [];
  page.on('request', request => requests.push({ url: request.url(), type: request.resourceType() }));
  await page.goto('/welcome/en.html');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('FICTIONAL_PRIVATE_SENTINEL')).toHaveCount(0);
  expect(requests.filter(request => ['script', 'xhr', 'fetch', 'websocket'].includes(request.type))).toEqual([]);
  expect(requests.every(request => new URL(request.url).origin === new URL(page.url()).origin)).toBe(true);
  await page.getByRole('link', { name: 'Open the app' }).first().click();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('public-landing-regression'))).toBe('FICTIONAL_PRIVATE_SENTINEL');
});

test('keeps content and keyboard focus usable at narrow mobile and desktop widths', async ({ page }) => {
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 824 });
    for (const locale of ['de', 'es', 'en']) {
      await page.goto('/welcome/' + locale + '.html');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.keyboard.press('Tab');
      await expect(page.locator('.skip')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('#content')).toBeFocused();
      const bounds = await page.locator('.hero .cta').boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      expect(await page.locator('img').evaluateAll(elements => elements.every(element => element.complete && element.naturalWidth > 0))).toBe(true);
    }
  }
});
