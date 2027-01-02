import { test, expect } from './local-fixtures.js';

const key = 'vorratsmanager:v2:demo';
const fixture = {
  stock: [], catalog: [], freezerLayouts: [], freezerLog: [], shopping: [], plan: [], purchases: [], cooks: [], kitchenLayouts: [],
  freezerMeals: [
    { id: 'm1', name: 'Fictional soup', category: 'Suppe', portions: 0, small: 0, date: '2026-01-01',
      recipeServings: 4, recipeIngredients: [{ name: 'Carrot', qty: 100, unit: 'g' }], recipeSteps: ['Cook carrots'] },
    { id: 'm2', name: 'Fictional ingredient', freezerItemType: 'ingredient', portions: 2, small: 0, date: '2026-01-01' }
  ]
};
const read = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
const navigate = page => page.getByRole('button', { name: 'Rezepte', exact: true }).click();

test('recipes are reachable, responsive, and saved independently of freezer stock', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.evaluate(({ key, fixture }) => localStorage.setItem(key, JSON.stringify(fixture)), { key, fixture });
  await page.reload();
  const mobile = testInfo.project.name.includes('mobile');
  if (mobile) await page.setViewportSize({ width: 320, height: 720 });
  await navigate(page);
  await expect(page.getByRole('heading', { name: 'Rezepte', exact: true })).toBeVisible();
  const before = await read(page);
  await expect(page.getByRole('button', { name: /Fictional soup/ })).toContainText('Einfrieren: offen');
  await expect(page.getByRole('button', { name: /Fictional ingredient/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Fictional soup/ }).click();
  await expect(page.getByText('Cook carrots')).toBeVisible();
  await expect(page.getByText('100 g')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await read(page)).toEqual(before);
  if (mobile) await page.getByRole('button', { name: 'Alle Rezepte' }).click();
  await page.getByRole('button', { name: 'Neues Rezept', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name des Rezepts', exact: true }).fill('Fictional pasta');
  await page.getByLabel('Neu / zum Ausprobieren',{exact:true}).check();
  await page.getByRole('combobox',{name:'Einfrierbar',exact:true}).selectOption('no');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect.poll(async () => (await read(page)).freezerMeals.find(meal => meal.name === 'Fictional pasta')?.portions).toBe(0);
  expect((await read(page)).stock).toEqual(before.stock);
  expect((await read(page)).freezerLog).toEqual(before.freezerLog);
  await page.reload();
  await navigate(page);
  const saved = page.getByRole('button', { name: /Fictional pasta/ });
  await expect(saved).toBeVisible();
  await expect(saved).toContainText('Neu / zum Ausprobieren');
  await expect(saved).toContainText('Nicht einfrierbar');
  expect(await read(page)).toMatchObject({freezerMeals:expect.arrayContaining([expect.objectContaining({name:'Fictional pasta',recipeToTry:true,recipeFreezable:false})])});
});

test('a long frozen recipe opens in its own detail without stretching adjacent cards', async ({ page }, testInfo) => {
  if (testInfo.project.name.includes('mobile')) await page.setViewportSize({ width: 320, height: 720 });
  const meal = { id: 'long', name: 'Test Zucchini', portions: 3, small: 0, date: '2026-02-01',
    location: 'Test freezer', box: '', recipeText: 'Simmer the vegetables. '.repeat(400),
    recipeUrl: 'https://example.invalid/vegetables', pdfPath: 'fixture/vegetables.pdf',
    ingredients: [{ name: 'Fictional spice', qty: 1 }] };
  const sibling = { id: 'other', name: 'Test Apple', portions: 1, small: 0, date: meal.date,
    location: meal.location, box: '', ingredients: [] };
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.evaluate(({ key, data }) => localStorage.setItem(key, JSON.stringify(data)),
    { key, data: { ...fixture, freezerMeals: [sibling, meal] } });
  await page.reload();
  await page.getByRole('navigation', { name: 'Hauptnavigation' })
    .getByRole('button', { name: 'Gefrierschrank', exact: true }).click();
  await page.getByRole('button', { name: 'Bestand', exact: true }).click();
  await page.getByRole('textbox', { name: 'Gericht suchen…', exact: true }).fill('Test');
  const card = page.locator('[data-freezer-meal-id="long"]');
  const other = page.locator('[data-freezer-meal-id="other"]');
  await expect(other).toBeVisible();
  await expect(card.locator('time')).toHaveAttribute('datetime', meal.date);
  const height = (await other.boundingBox()).height;
  const before = await read(page);
  await card.getByRole('button', { name: 'Details: ' + meal.name }).click();
  await expect(card).not.toContainText('Simmer');
  await expect(card).not.toContainText('Fictional spice');
  await expect(card).not.toContainText('PDF');
  await expect(card.locator('a')).toHaveCount(0);
  expect((await other.boundingBox()).height).toBeCloseTo(height, 0);
  expect((await card.boundingBox()).height).toBeLessThan(600);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  const open = card.getByRole('button', { name: 'Rezept öffnen' });
  expect((await open.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await open.press('Enter');
  const detail = page.getByRole('article', { name: 'Rezeptdetails' });
  await expect(detail.getByRole('heading', { name: meal.name })).toBeVisible();
  await expect(detail).toContainText('Fictional spice');
  await expect(detail).toContainText(meal.recipeText.trim());
  await expect(detail.locator('a')).toHaveAttribute('href', meal.recipeUrl);
  expect((await read(page)).freezerMeals).toEqual(before.freezerMeals);
});

test('selecting a recipe at the bottom of a long list reveals its detail on desktop and mobile',async({page},testInfo)=>{
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus',{exact:true})).toBeVisible();
  const meals=Array.from({length:28},(_,index)=>({...fixture.freezerMeals[0],id:'scroll-'+index,name:'Scroll fixture '+String(index).padStart(2,'0')}));
  await page.evaluate(({key,data})=>localStorage.setItem(key,JSON.stringify(data)),{key,data:{...fixture,freezerMeals:meals}});
  await page.reload();
  const mobile=testInfo.project.name.includes('mobile');
  await page.setViewportSize(mobile?{width:360,height:800}:{width:1400,height:840});
  await page.emulateMedia({reducedMotion:'reduce'});
  await navigate(page);
  const before=await read(page);
  const target=page.getByRole('button',{name:/Scroll fixture 27/u});
  await target.scrollIntoViewIfNeeded();
  await target.click();
  const heading=page.getByRole('heading',{name:'Scroll fixture 27',exact:true});
  await expect(heading).toBeInViewport();
  await expect(heading).toBeFocused();
  expect(await read(page)).toEqual(before);
  if(mobile){
    await page.getByRole('button',{name:'Alle Rezepte',exact:true}).click();
    await expect(page.getByRole('textbox',{name:'Rezept suchen…'})).toBeVisible();
  }
});
