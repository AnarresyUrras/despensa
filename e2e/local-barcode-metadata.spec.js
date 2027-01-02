import { test, expect } from '@playwright/test';

const source = 'https://world.openfoodfacts.org';
const endpoint = '/api/v2/product/';
const code = '0123456789012';
const noDataCode = '0123456789013';
const button = (root, name) => root.getByRole('button', { name, exact: true });

test('barcode suggestions identify their source and fall back without saving or real outbound calls', async ({ context, page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  expect(new URL(origin).hostname).toBe('127.0.0.1');
  const outbound = [];
  const requests = [];
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) return route.continue();
    if (url.origin === source && request.method() === 'GET' &&
        [endpoint + code + '.json', endpoint + noDataCode + '.json'].includes(url.pathname)) {
      requests.push({ path: url.pathname, fields: url.searchParams.get('fields'), headers: await request.allHeaders() });
      return route.fulfill({ status: url.pathname.endsWith(code + '.json') ? 200 : 404,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': origin },
        body: JSON.stringify(url.pathname.endsWith(code + '.json') ? {
          status: 1, product: { product_name_de: 'Fiktives Testprodukt', product_quantity: 500, product_quantity_unit: 'g' }
        } : { status: 0 })
      });
    }
    outbound.push(url.origin);
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*', async socket => {
    outbound.push(new URL(socket.url()).origin);
    await socket.close();
  });
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  const readDemo = () => page.evaluate(() => localStorage.getItem('vorratsmanager:v2:demo'));
  await expect.poll(readDemo).not.toBeNull();
  const before = await readDemo();
  const notices = page.getByRole('link',{ name: 'Drittanbieter-Hinweise' });
  await expect(notices).toHaveAttribute('href','/third-party-notices/index.html');
  const response = await page.request.get('/third-party-notices/index.html');
  expect(response.ok()).toBe(true);
  expect(await response.text()).toContain('Open Food Facts');

  await button(page.getByRole('navigation', { name: 'Hauptnavigation' }), 'Vorrat').click();
  const openScanner = async value => {
    await button(page,'Barcode scannen').click();
    const scanner = page.getByRole('dialog',{ name: 'Barcode scannen' });
    await expect(scanner.getByRole('link',{ name: 'Open Food Facts' })).toHaveAttribute('href',source+'/');
    await expect(scanner.getByRole('link',{ name: 'ODbL' })).toBeVisible();
    await scanner.getByRole('textbox',{name:'EAN',exact:true}).fill(value);
    await button(scanner,'OK').click();
  };
  await openScanner(code);
  await expect(page.getByText('Vorschlag von Open Food Facts: Fiktives Testprodukt. Bitte prüfen.',{exact:true})).toBeVisible();
  const review = page.getByRole('group',{name:'Gescanntes Produkt'});
  await expect(review).toBeVisible();
  await expect(review.getByRole('spinbutton').first()).toHaveValue('500');
  expect(await readDemo()).toBe(before);
  await button(review,'Gescanntes Produkt verwerfen').click();
  await openScanner(noDataCode);
  await expect(page.getByText('Keine Produktdaten für Barcode '+noDataCode+' verfügbar. Bitte die Angaben manuell eintragen.',{exact:true})).toBeVisible();
  await expect(page.getByRole('form',{name:'Produkt manuell hinzufügen'})).toBeVisible();
  expect(await readDemo()).toBe(before);
  expect(requests.map(request => request.path)).toEqual([endpoint+code+'.json', endpoint+noDataCode+'.json']);
  for (const request of requests) {
    expect(request.fields).toBe('product_name,product_name_de,product_quantity,product_quantity_unit');
    expect(request.headers).not.toHaveProperty('authorization');
    expect(request.headers).not.toHaveProperty('cookie');
    expect(request.headers).not.toHaveProperty('referer');
  }
  expect(outbound).toEqual([]);
});
