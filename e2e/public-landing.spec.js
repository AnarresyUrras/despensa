import { test, expect } from '@playwright/test';

test.describe('public product information without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('serves localized HTML and switches languages using ordinary links', async ({ page }) => {
    const response = await page.goto('/welcome/de.html');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/html');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Vorratsmanager für deine Küche und deinen Gefrierschrank.');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.getByRole('link', { name: 'Deutsch', exact: true })).toHaveAttribute('aria-current', 'page');
    await page.getByRole('link', { name: 'Español', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Organiza tu despensa y congelador en una sola app.');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await page.getByRole('link', { name: 'English', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your pantry inventory and freezer, in one app.');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://www.squiroo.app/welcome/en.html');
    await expect(page.getByRole('article')).toHaveCount(6);
    await expect(page.getByRole('heading', { name: 'Receipts and prices' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Grocery spending' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'In your browser or on your home screen' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your household stays yours' })).toBeVisible();
    await expect(page.locator('figure figcaption')).toHaveCount(2);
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
      for (const image of await page.locator('img').all()) {
        // The lower screenshot is intentionally lazy-loaded.
        await image.scrollIntoViewIfNeeded();
        await expect.poll(() => image.evaluate(element => element.complete && element.naturalWidth > 0)).toBe(true);
      }
      await expect(page.locator('figure img').first()).toHaveAttribute('width', '1440');
      await expect(page.locator('figure img').last()).toHaveAttribute('width', '390');
    }
  }
});

test('freezer guide is linked, readable without JavaScript and switches to corresponding translated guide',async({browser})=>{
  const context=await browser.newContext({javaScriptEnabled:false,viewport:{width:320,height:824},serviceWorkers:'block'});
  try{
    const page=await context.newPage();
    const base=test.info().project.use.baseURL;
    const requests=[];
    page.on('request',req=>requests.push(req));
    await page.goto(new URL('/welcome/de.html',base).href);
    await page.getByRole('link',{name:'Anleitung: Gefrierschrank organisieren',exact:true}).click();
    await expect(page.getByRole('heading',{level:1})).toHaveText('Gefrierschrank organisieren, ohne jede Schublade zu öffnen.');
    await page.getByRole('link',{name:'Español',exact:true}).click();
    await expect(page.getByRole('heading',{level:1})).toHaveText('Organiza el congelador sin abrir todos los cajones.');
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href','https://www.squiroo.app/welcome/freezer-es.html');
    await page.getByRole('link',{name:'English',exact:true}).click();
    await expect(page.getByRole('heading',{level:1})).toHaveText('Organise your freezer without opening every drawer.');
    for (const width of [320,390,1440]){
      await page.setViewportSize({width,height:824});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const cta=await page.locator('.hero .cta').boundingBox();
      expect(cta.height).toBeGreaterThanOrEqual(44);
      expect(cta.x+cta.width).toBeLessThanOrEqual(width);
      await expect.poll(()=>page.locator('figure img').evaluate(img=>img.complete&&img.naturalWidth===1440)).toBe(true);
    }
    await page.getByRole('link',{name:'All Squiroo features',exact:true}).click();
    await expect(page).toHaveURL(/\/welcome\/en\.html$/);
    expect(requests.filter(req=>['script','xhr','fetch','websocket'].includes(req.resourceType()))).toEqual([]);
    expect(requests.every(req=>new URL(req.url()).origin===new URL(base).origin)).toBe(true);
  }finally{await context.close();}
});
