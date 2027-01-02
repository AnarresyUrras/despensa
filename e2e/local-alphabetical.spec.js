import { test, expect } from '@playwright/test';

test('displays shopping names alphabetically without rewriting the saved order', async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL).origin;
  const blocked = [];
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    blocked.push(new URL(route.request().url()).origin);
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*',async socket=>{blocked.push(new URL(socket.url()).origin);await socket.close();});
  const key = 'vorratsmanager:v2:demo';
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  const names = ['Zucker','Äpfel 10','Apfel 2'];
  await page.evaluate(({key,names}) => {
    const data = JSON.parse(localStorage.getItem(key));
    data.stock = [];
    data.catalog = [];
    data.shopping = names.map((name,index) => ({ id:'alphabetical-'+index, name, qty:1, unit:'', done:false, auto:false }));
    localStorage.setItem(key,JSON.stringify(data));
  }, {key,names});
  await page.reload();
  await page.getByRole('navigation', {name:'Hauptnavigation'}).getByRole('button', {name:'Einkaufsliste',exact:true}).click();
  const buttons = page.locator('.shopping-row:not(.completed) .check');
  await expect(buttons).toHaveCount(3);
  const ordered = await buttons.evaluateAll(items => items.map(item => item.getAttribute('aria-label')));
  expect(ordered).toEqual(['Apfel 2 abhaken','Äpfel 10 abhaken','Zucker abhaken']);
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).shopping.map(item=>item.name),key)).toEqual(names);
  expect(blocked).toEqual([]);
});
