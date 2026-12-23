import { test, expect } from './local-fixtures.js';

const key = 'squiroo:theme:v1';
const demoKey = 'vorratsmanager:v2:demo';
const html = page => page.locator('html');

async function navigate(page, label) {
  const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
  const button = nav.getByRole('button', { name: label, exact: true });
  if (!await button.isVisible()) await nav.getByRole('button', { name: 'Mehr', exact: true }).click();
  await button.click();
  await expect(nav.locator('button[aria-current=page]')).toHaveAttribute('aria-label', label);
}

async function start(page) {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(k => localStorage.getItem(k), demoKey)).not.toBeNull();
}

async function paletteRatios(page) {
  return page.evaluate(() => {
    const styles = getComputedStyle(document.documentElement);
    const luminance = name => {
      let value = styles.getPropertyValue('--color-' + name).trim();
      if (value.length === 4) value = '#' + [...value.slice(1)].map(c => c+c).join('');
      const colors = [1,3,5].map(i => parseInt(value.slice(i,i+2),16) / 255)
        .map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
      return colors.reduce((sum,n,i) => sum + n * [.2126,.7152,.0722][i],0);
    };
    const ratio = (a,b) => {
      const values = [luminance(a), luminance(b)].sort((x,y) => y-x);
      return (values[0]+.05)/(values[1]+.05);
    };
    const roles = ['success','warning','danger','info','pantry','freezer','shopping','offers','expenses','cooking','fish'];
    return {
      text: [['text','surface'], ['text','canvas'], ['muted','surface'], ['muted','canvas'], ['primary','surface'],
        ['primary','selected'], ['on-primary','primary'], ['on-danger','danger'], ...roles.map(role => [role,role+'-surface'])]
        .map(([a,b]) => [a,b,ratio(a,b)]),
      controls: ['control-border','focus','shop-rewe','shop-kaufland','shop-lidl','shop-aldi','shop-norma','shop-other']
        .map(role => [role,ratio(role,'surface')])
    };
  });
}

test('device appearance switches immediately, follows the system away from settings, and persists before hydration', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await start(page);
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  const before = await page.evaluate(k => localStorage.getItem(k), demoKey);
  await navigate(page, 'Einstellungen');
  const appearance = page.getByRole('combobox', { name: 'Darstellung' });
  await expect(appearance).toHaveValue('light');
  await appearance.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(appearance).toBeFocused();
  expect(await appearance.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid');
  expect((await appearance.boundingBox()).height).toBeGreaterThanOrEqual(44);

  await appearance.selectOption('system');
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await navigate(page, 'Übersicht');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await navigate(page, 'Einstellungen');
  await appearance.selectOption('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe('dark');
  // Block the built JS bundle on a reload: the pre-paint bootstrap must still
  // set the theme and browser chrome without React running.
  const pattern = /\/assets\/index-[^/]+\.js$/;
  await page.route(pattern, route => route.abort());
  await page.reload();
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#141c18');
  await expect(page.locator('#root')).toBeEmpty();
  await page.unroute(pattern);
  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await navigate(page, 'Einstellungen');
  await expect(appearance).toHaveValue('dark');
  expect(await page.evaluate(k => localStorage.getItem(k), demoKey)).toBe(before);
  await appearance.selectOption('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
});

test('both semantic palettes retain text, status, focus, and chart contrast; all main screens fit mobile and desktop', async ({ page }) => {
  test.setTimeout(60_000);
  await start(page);
  // Populate the local demo with wholly fictional chart and stock data.
  await page.evaluate(k => {
    const data = JSON.parse(localStorage.getItem(k));
    const today = new Date();
    const date = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0,10);
    data.stock = [{ id: 'theme-stock', productId: 'theme-product', name: 'Fiktiver Tee', location: 'Schrank 1',
      unit: 'Packungen', closed: 1, opened: 0, min: 2, packSize: 500, packUnit: 'g' }];
    data.catalog = [{ id: 'theme-product', name: 'Fiktiver Tee', defaultLocation: 'Schrank 1',
      packSize: 500, unit: 'g', usualPrice: 3, targetPrice: 2 }];
    data.purchases = ['Rewe','Kaufland','Lidl','Aldi','Norma','Andere'].map((shop,index) => ({
      id: 'theme-purchase-' + index, productId: 'theme-product', name: 'Fiktiver Tee', shop, date, qty: 1, price: 2, usual: 3, saving: 1
    }));
    localStorage.setItem(k, JSON.stringify(data));
  }, demoKey);
  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  const screens = ['Übersicht', 'Vorrat', 'Gefrierschrank', 'Rezepte', 'Einkaufsliste', 'Angebote', 'Ausgaben', 'Einstellungen'];
  for (const theme of ['light','dark']) {
    await navigate(page, 'Einstellungen');
    await page.getByRole('combobox', { name: 'Darstellung' }).selectOption(theme);
    const ratios = await paletteRatios(page);
    for (const [front, back, value] of ratios.text) expect(value, front+' on '+back+' ('+theme+')').toBeGreaterThanOrEqual(4.5);
    for (const [role, value] of ratios.controls) expect(value, role+' ('+theme+')').toBeGreaterThanOrEqual(3);
    for (const width of [320,390,1440]) {
      await page.setViewportSize({ width, height: 824 });
      for (const screen of screens) {
        await navigate(page, screen);
        await expect(page.getByRole('main')).toBeVisible();
        await expect(html(page)).toHaveAttribute('data-theme',theme);
        await expect(page.getByRole('img', { name: 'Squiroo' })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
        // Actual visible surfaces, not just token values.
        const card = page.locator('.card:visible').first();
        if (screen === 'Ausgaben') {
          const swatches = page.locator('.ux07-distribution-legend .ux07-shop-dot');
          await expect(swatches).toHaveCount(6);
          const colors = await swatches.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundColor));
          expect(new Set(colors).size).toBe(6);
          await expect(page.locator('.ux07-distribution-legend')).toContainText('Norma');
        }
        if (await card.count()) {
          const contrast = await card.evaluate(el => {
            const luminance = value => value.match(/[\d.]+/g).slice(0,3).map(Number)
              .map(v => { v /= 255; return v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4; })
              .reduce((sum,v,i) => sum + v*[.2126,.7152,.0722][i],0);
            let surface = el;
            while (getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)' && surface.parentElement) surface = surface.parentElement;
            const background = getComputedStyle(surface).backgroundColor;
            const values = [luminance(getComputedStyle(el).color),luminance(background)].sort((a,b) => b-a);
            return { background, ratio: (values[0]+.05)/(values[1]+.05) };
          });
          expect(contrast.ratio, screen + ' actual card ('+theme+')').toBeGreaterThanOrEqual(4.5);
          if (theme === 'dark') expect(contrast.background).not.toBe('rgb(255, 255, 255)');
        }
      }
    }
  }
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('es');
  await expect(page.getByRole('combobox', { name: 'Apariencia' })).toHaveValue('dark');
  await page.getByRole('combobox', { name: 'Idioma' }).selectOption('en');
  await expect(page.getByRole('combobox', { name: 'Appearance' })).toHaveValue('dark');
  await expect(page.getByRole('combobox', { name: 'Appearance' }).locator('option')).toHaveText(['Light','Dark','System']);
});
