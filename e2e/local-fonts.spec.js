import { test, expect } from './local-fixtures.js';

test('loads branded Latin and Latin-Extended fonts from Squiroo without an external font service', async ({ page }) => {
  const fontRequests = [];
  page.on('request', request => {
    if (request.resourceType() === 'font') fontRequests.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();

  // Exercise both the body and heading fonts in their existing weights,
  // including German/Spanish punctuation and extended Latin characters
  // used in names. A merely successful fallback is insufficient.
  const loaded = await page.evaluate(async () => {
    const descriptors = ["400 16px 'DM Sans'", "700 16px 'DM Sans'", "500 16px Manrope", "800 16px Manrope"];
    const samples = ['ÄÖüß, ¿Qué? ¡Sí! €', 'Łẞİ'];
    const results = [];
    for (const descriptor of descriptors) {
      for (const sample of samples) {
        const faces = await document.fonts.load(descriptor, sample);
        results.push(faces.length > 0 && faces.every(face => face.status === 'loaded'));
      }
    }
    await document.fonts.ready;
    return {
      results,
      bodyFamily: getComputedStyle(document.documentElement).fontFamily
    };
  });

  expect(loaded.results).toEqual(Array(8).fill(true));
  expect(loaded.bodyFamily).toContain('DM Sans');

  const origin = new URL(page.url()).origin;
  const expected = [
    '/fonts/dm-sans-latin.woff2',
    '/fonts/dm-sans-latin-ext.woff2',
    '/fonts/manrope-latin.woff2',
    '/fonts/manrope-latin-ext.woff2'
  ];
  expect(new Set(fontRequests.map(url => new URL(url).pathname))).toEqual(new Set(expected));
  expect(fontRequests.every(url => new URL(url).origin === origin)).toBe(true);

  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 824 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toBeVisible();
  }
});
