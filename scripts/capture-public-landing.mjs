// Generate the public screenshots from the actual local app, with only
// fictional fixture data. The capture cannot contact Supabase or any other
// external origin and never reuses a signed-in browser or persisted profile.
// First serve a credential-free build on http://127.0.0.1:4187/.
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const origin = 'http://127.0.0.1:4187';
const demoKey = 'vorratsmanager:v2:demo';
const fixtures = {
  de: { locale: 'de-DE', mode: 'Lokaler Modus', nav: 'Hauptnavigation', pantry: 'Vorrat', kitchen: 'Meine Küche', wall: 'Küchenwand', cabinet: 'Vorratsschrank', upper: 'Oberschrank', fridge: 'Kühlschrank', drawer: 'Schublade', shopping: 'Einkaufsliste', more: 'Mehr', rice: 'Basmatireis', pasta: 'Penne', oats: 'Haferflocken', beans: 'Kidneybohnen', unit: 'Packungen', cans: 'Dosen', buy: ['Tomaten', 'Milch', 'Äpfel', 'Olivenöl'] },
  es: { locale: 'es-ES', mode: 'Modo local', nav: 'Navegación principal', pantry: 'Despensa', kitchen: 'Mi cocina', wall: 'Pared de la cocina', cabinet: 'Armario de despensa', upper: 'Armario superior', fridge: 'Nevera', drawer: 'Cajón', shopping: 'Lista de la compra', more: 'Más', rice: 'Arroz basmati', pasta: 'Penne', oats: 'Copos de avena', beans: 'Alubias rojas', unit: 'Envases', cans: 'Latas', buy: ['Tomates', 'Leche', 'Manzanas', 'Aceite de oliva'] },
  en: { locale: 'en-GB', mode: 'Local mode', nav: 'Main navigation', pantry: 'Pantry', kitchen: 'My kitchen', wall: 'Kitchen wall', cabinet: 'Pantry cabinet', upper: 'Upper cabinet', fridge: 'Fridge', drawer: 'Drawer', shopping: 'Shopping list', more: 'More', rice: 'Basmati rice', pasta: 'Penne', oats: 'Rolled oats', beans: 'Kidney beans', unit: 'Packages', cans: 'Cans', buy: ['Tomatoes', 'Milk', 'Apples', 'Olive oil'] }
};

async function openDemo(browser, fixture, viewport) {
  const context = await browser.newContext({ locale: fixture.locale, viewport, deviceScaleFactor: 1, colorScheme: 'light', serviceWorkers: 'block' });
  const unexpected = [];
  await context.route('**/*', async route => {
    const request = route.request();
    if (new URL(request.url()).origin === origin) await route.continue();
    else if (request.resourceType() === 'stylesheet' && new URL(request.url()).hostname === 'fonts.googleapis.com') {
      await route.fulfill({ contentType: 'text/css', body: '/* deterministic local font fallback */' });
    } else {
      unexpected.push(new URL(request.url()).origin);
      await route.abort();
    }
  });
  await context.routeWebSocket('**/*', async socket => { unexpected.push(new URL(socket.url()).origin); await socket.close(); });
  const page = await context.newPage();
  await page.goto(origin);
  await page.getByText(fixture.mode, { exact: true }).waitFor();
  // The actual demo creates default categories. Replace all content records
  // with an explicit fixture, retaining only those empty location definitions.
  await page.waitForFunction(key => Boolean(localStorage.getItem(key)), demoKey);
  await page.evaluate(({ key, f }) => {
    const original = JSON.parse(localStorage.getItem(key));
    const first = original.categories.find(row => row.name === 'Schrank 1');
    const second = original.categories.find(row => row.name === 'Schrank 2');
    const fridge = original.categories.find(row => row.name === 'Kühlschrank');
    if (!first || !second || !fridge) throw new Error('Expected local demo locations');
    const stock = [
      { id: 'landing-rice', name: f.rice, location: first.name, closed: 3, opened: 1, unit: f.unit },
      { id: 'landing-pasta', name: f.pasta, location: first.name, closed: 2, opened: 0, unit: f.unit },
      { id: 'landing-oats', name: f.oats, location: first.name, closed: 2, opened: 1, unit: f.unit },
      { id: 'landing-beans', name: f.beans, location: second.name, closed: 4, opened: 0, unit: f.cans }
    ];
    const furniture = [
      ['upper-a', f.upper, 'upper-cabinet', '#E3D4B9', 1, 1, 7, 4],
      ['upper-b', f.upper + ' 2', 'upper-cabinet', '#DCEBDD', 9, 1, 8, 4, second.id],
      ['counter', '—', 'countertop', '#AD9E82', 1, 8, 16, 1],
      ['cabinet-a', f.cabinet, 'lower-cabinet', '#E3D4B9', 1, 9, 8, 4, first.id],
      ['drawer', f.drawer, 'drawer', '#DCEBDD', 9, 9, 8, 4],
      ['fridge', f.fridge, 'refrigerator', '#D8E3E4', 18, 1, 5, 12, fridge.id]
    ].map(([id, name, type, color, x, y, width, height, locationId]) => ({ id: 'landing-' + id, name, type, color, x, y, width, height, ...(locationId ? { locationId } : {}) }));
    const data = { categories: original.categories, stock,
      kitchenLayouts: [{ id: 'kitchen-layout:household', walls: [{ id: 'landing-wall', name: f.wall, width: 24, height: 14, furniture }] }],
      shopping: f.buy.map((name, index) => ({ id: `landing-shopping-${index}`, name, qty: [500, 1, 3, 1][index], unit: ['g', 'l', '', ''][index], done: index === 3 })),
      freezerMeals: [], freezerLayouts: [], freezerLog: [], catalog: [], plan: [], purchases: [], cooks: [] };
    localStorage.setItem(key, JSON.stringify(data));
  }, { key: demoKey, f: fixture });
  await page.reload();
  await page.getByText(fixture.mode, { exact: true }).waitFor();
  return { page, context, unexpected };
}

async function navigate(page, f, label) {
  const nav = page.getByRole('navigation', { name: f.nav });
  const button = nav.getByRole('button', { name: label, exact: true });
  if (!await button.isVisible()) await nav.getByRole('button', { name: f.more, exact: true }).click();
  await button.click();
}
const target = (locale, kind) => fileURLToPath(new URL(`../public/welcome/example-${kind}-${locale}.jpg`, import.meta.url));
const browser = await chromium.launch();
try {
  for (const [locale, f] of Object.entries(fixtures)) {
    const desktop = await openDemo(browser, f, { width: 1440, height: 880 });
    try {
      await navigate(desktop.page, f, f.pantry);
      await desktop.page.getByRole('button', { name: f.kitchen, exact: true }).click();
      await desktop.page.locator('.kitchen-workspace select').selectOption('landing-cabinet-a');
      await desktop.page.locator('.kitchen-inventory-results').getByText(f.rice, { exact: true }).waitFor();
      await desktop.page.screenshot({ path: target(locale, 'kitchen'), type: 'jpeg', quality: 84, animations: 'disabled' });
      if (desktop.unexpected.length) throw new Error('Unexpected nonlocal request');
    } finally { await desktop.context.close(); }
    const mobile = await openDemo(browser, f, { width: 390, height: 900 });
    try {
      await navigate(mobile.page, f, f.shopping);
      await mobile.page.locator('.shopping-list-groups').getByText(f.buy[1], { exact: false }).first().waitFor();
      await mobile.page.screenshot({ path: target(locale, 'shopping'), type: 'jpeg', quality: 84, animations: 'disabled' });
      if (mobile.unexpected.length) throw new Error('Unexpected nonlocal request');
    } finally { await mobile.context.close(); }
  }
} finally { await browser.close(); }
