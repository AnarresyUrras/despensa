import { test, expect, signIn, nav } from './fixture.mjs';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

test('shares the household food budget, reconciles and exports recorded expenses, rejects outsider/stale writes', async ({ page, browser, households: home }) => {
  const { a, b, c, shared } = home;
  const name = '= E2E fictional grocery';
  await signIn(page, a);
  await nav(page, 'Ausgaben');
  const panel = page.getByRole('region', { name: 'Haushaltsbudget', exact: true });
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Analyse', exact: true }).click();
  await expect(panel).toBeVisible();
  const button = (scope, title) => scope.getByRole('button', { name: title, exact: true });
  await button(panel, 'Budget konfigurieren').click();
  const editor = panel.getByRole('form', { name: 'Budget-Einstellungen', exact: true });
  await editor.getByLabel('Monatsbudget (€)', { exact: true }).fill('5.00');
  await editor.getByLabel('Vergleichspreis je gekauftem Essen (€)', { exact: true }).fill('8.50');
  await button(editor, 'Speichern').click();
  await expect(editor).toHaveCount(0);
  const hidden = await c.client.from('household_food_budget').select('*').eq('household_id', shared.id);
  expect(hidden.error).toBeNull();
  expect(hidden.data).toEqual([]);
  const readSettings = async client => {
    const { data, error } = await client.from('household_food_budget').select('revision,settings').eq('household_id', shared.id).single();
    expect(error).toBeNull();
    return data;
  };
  const settings = await readSettings(a.client);
  expect(settings).toMatchObject({ revision: 1, settings: { mealCents: 850 } });
  expect(Object.values(settings.settings.monthly)).toEqual([500]);
  expect(await readSettings(b.client)).toEqual(settings);
  const invalid = await a.client.rpc('save_household_food_budget', { p_household_id: shared.id, p_expected_revision: 1,
    p_settings: { ...settings.settings, mealCents: -100 } });
  expect(invalid.error?.code).toBe('22023');
  const rejected = await c.client.rpc('save_household_food_budget', { p_household_id: shared.id,
    p_expected_revision: 1, p_settings: settings.settings });
  expect(rejected.error?.code).toBe('42501');
  const directWrite = await a.client.from('household_food_budget').update({ revision: 8 }).eq('household_id', shared.id);
  expect(directWrite.error).toBeTruthy();
  const stale = await b.client.rpc('save_household_food_budget', { p_household_id: shared.id, p_expected_revision: 0,
    p_settings: { ...settings.settings, mealCents: 799 } });
  expect(stale.error?.code).toBe('PT409');

  await button(page, 'Einkauf erfassen').click();
  await page.getByLabel('Beschreibung', { exact: true }).fill(name);
  await page.getByLabel('Betrag (€)', { exact: true }).fill('7.61');
  await button(page, 'Einkauf speichern').click();
  const purchases = async () => {
    const result = await a.client.from('household_items').select('id,data').eq('household_id', shared.id).eq('kind','purchase');
    expect(result.error).toBeNull();
    return result.data;
  };
  await expect.poll(async () => (await purchases()).map(row => row.data.totalCents)).toEqual([761]);
  const [booked] = await purchases();
  expect(booked.data.date.slice(0, 7)).toBe(Object.keys(settings.settings.monthly)[0]);
  await button(page, 'Analyse').click();
  await expect(panel.locator('.budget-balance')).toHaveText(/Verbleibend\s*5,00\s*€/u, { timeout: 15000 });
  await panel.getByText('Ausgabenanalyse und Export', { exact: true }).click();
  const breakdown = panel.getByRole('region', { name: 'Aufschlüsselung' });
  await breakdown.getByRole('button', { name: /Nicht klassifiziert/ }).click();
  await breakdown.getByRole('combobox', { name: /Ausgabenzweck/ }).selectOption('food');
  await expect(panel.locator('.budget-balance')).toHaveText(/Budget überschritten um\s*2,61\s*€/u, { timeout: 15000 });
  await expect(panel.getByText(/7,61\s*€/u).first()).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await button(panel, 'CSV herunterladen').click();
  const download = await downloadPromise;
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain("'= E2E fictional grocery");
  expect(csv).toContain('7,61');

  const peer = await browser.newContext({ locale: 'de-DE' });
  try {
    const peerPage = await peer.newPage();
    await signIn(peerPage, b);
    await nav(peerPage, 'Ausgaben');
    await button(peerPage, 'Analyse').click();
    const peerPanel = peerPage.getByRole('region', { name: 'Haushaltsbudget', exact: true });
    await expect(peerPanel.locator('.budget-balance')).toHaveText(/Budget überschritten um\s*2,61\s*€/u);
    await button(peerPanel, 'Budget konfigurieren').click();
    await peerPanel.getByLabel('Monatsbudget (€)', { exact: true }).fill('20');
    await button(peerPanel, 'Speichern').click();
    await expect(peerPanel.locator('.budget-balance')).toHaveText(/Verbleibend\s*12,39\s*€/u);
    await expect(panel.locator('.budget-balance')).toHaveText(/Verbleibend\s*12,39\s*€/u, { timeout: 12000 });
  } finally { await peer.close(); }

  await button(page, 'Einkäufe').click();
  const row = page.getByRole('table', { name: 'Erfasste Einkäufe' }).getByRole('row').filter({ hasText: /7,61\s*€/u });
  await button(row, 'Fehlerhaften Einkauf stornieren').click();
  await button(page.getByRole('form', { name: 'Fehlerhaften Einkauf stornieren' }), 'Nur Ausgabe stornieren').click();
  await expect(row.getByRole('status')).toHaveText('Storniert');
  await button(page, 'Analyse').click();
  await expect(panel.locator('.budget-balance')).toHaveText(/Verbleibend\s*20,00\s*€/u);
  await page.reload();
  await nav(page, 'Ausgaben');
  await button(page, 'Analyse').click();
  await expect(panel.locator('.budget-balance')).toHaveText(/Verbleibend\s*20,00\s*€/u);
  expect(await purchases()).toEqual([booked]);
});

test('mixed product and deposit purchase with a coupon reconciles, and estimates use actual product prices', async ({ page, ownerHousehold: home }) => {
  test.setTimeout(60000);
  const { a, shared } = home;
  const rpc = async (action, payload) => {
    const { data, error } = await a.client.rpc(action, { p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: payload });
    expect(error).toBeNull();
    return data;
  };
  const rows = async kind => {
    const { data, error } = await a.client.from('household_items').select('data').eq('household_id', shared.id).eq('kind',kind);
    expect(error).toBeNull();
    return data.map(row => row.data);
  };
  const location = (await rows('location')).find(row => row.type === 'cabinet').id;
  const productName = 'E2E budget rice';
  const product = await rpc('create_normalized_manual_stock', {
    name: productName, ean: '', locationId: location, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 500, packUnit: 'g', closed: 1, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
  });
  const mealId = randomUUID();
  await rpc('mutate_normalized_recipe', { id: mealId, expected: null, changes: {
    name: 'E2E rice recipe', ingredients: [], recipeServings: 2, recipeSteps: ['Cook rice.'],
    recipeIngredients: [{ name: productName, qty: 500, unit: 'g', productId: product.productId, stockId: product.stockId }]
  } });
  await signIn(page, a);
  await nav(page, 'Ausgaben');
  const panel = page.getByRole('region', { name: 'Haushaltsbudget', exact: true });
  const button = (scope, title) => scope.getByRole('button', { name: title, exact: true });
  const label = (scope, title) => scope.getByLabel(title, { exact: true });
  const select = (scope, title) => scope.getByRole('combobox', { name: title, exact: true });
  await button(page, 'Einkauf erfassen').click();
  const purchase = page.locator('form').filter({ has: button(page, 'Einkauf speichern') });
  await label(purchase, 'Beschreibung').fill(productName);
  await label(purchase, 'Betrag (€)').fill('4.00');
  await select(purchase, 'Zuordnung').selectOption('existing');
  await select(purchase, 'Produkt').selectOption(product.productId);
  await select(purchase, 'Lagerort').selectOption(location);
  await button(purchase, 'Position hinzufügen').click();
  await label(purchase, 'Beschreibung').last().fill('Pfand');
  await label(purchase, 'Betrag (€)').last().fill('0.25');
  await label(purchase, 'Gesamtgutschein (€)').fill('0.50');
  await button(purchase, 'Einkauf speichern').click();
  await expect.poll(async () => (await rows('purchase')).map(row => row.totalCents)).toEqual([375]);
  await button(page, 'Analyse').click();
  await expect(panel.locator('.budget-progress span').filter({ hasText: 'Diesen Monat ausgegeben' })).toHaveText(/Diesen Monat ausgegeben\s*3,75\s*€/u);
  await panel.getByText('Ausgabenanalyse und Export', { exact: true }).click();
  const breakdown = panel.getByRole('region', { name: 'Aufschlüsselung' });
  const coupon = breakdown.getByRole('button', { name: /Globale Gutscheine/u });
  await expect(coupon).toContainText(/-0,50\s*€/u);
  await button(breakdown, 'Produkte').click();
  await breakdown.getByRole('button', { name: new RegExp(productName, 'u') }).click();
  const detail = breakdown.getByRole('region', { name: 'Positionen' });
  await expect(detail).toContainText(productName);
  await expect(detail).toContainText(/4,00\s*€/u);
  await expect(detail).toContainText(/500\s*g/u);
  await expect.poll(() => panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  const before = await rows('stock');

  await button(panel, 'Budget konfigurieren').click();
  const editor = panel.getByRole('form', { name: 'Budget-Einstellungen', exact: true });
  await label(editor, 'Vergleichspreis je gekauftem Essen (€)').fill('6');
  await select(editor, 'Produkt').first().selectOption(product.productId);
  await label(editor, 'Menge (g)').fill('500');
  await button(editor, 'Zum Warenkorb hinzufügen').click();
  await select(editor, 'Produkt').last().selectOption(product.productId);
  await label(editor, 'Menge (g)').fill('125');
  await button(editor, 'Abfall erfassen').click();
  await button(editor, 'Speichern').click();
  await expect(editor).toHaveCount(0);
  await expect(panel.locator('.budget-cost').first()).toContainText(/1,00\s*€/u); // Waste at recorded price, not cash expense.
  await panel.getByText('Geschätzte Kosten und Warenkorb', { exact: true }).click();
  await select(panel, 'Rezept / geschätzte Kochcharge').selectOption(mealId);
  await expect(panel.locator('dl > div').filter({ hasText: 'Geschätzte Kosten pro Portion' })).toContainText(/2,00\s*€/u); // 500 g = €4, two servings.
  await expect(panel.locator('dl > div').filter({ hasText: 'Hypothetisch vermiedene Kosten' })).toContainText(/8,00\s*€/u); // hypothetical avoidance €12 - €4
  expect(await rows('stock')).toEqual(before);
  expect((await rows('purchase')).map(row => row.totalCents)).toEqual([375]);
});

test('shows confirmed per-serving and planned portion costs in recipe library and Essensplan', async ({page, ownerHousehold:{a,shared}})=>{
  const rpc=async(action,payload,op=randomUUID())=>{
    const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:op,p_payload:payload});
    expect(error,action).toBeNull();return data;
  };
  const rows=async kind=>{
    const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);
    expect(error).toBeNull();return data.map(row=>row.data);
  };
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const tomorrow=new Date(Date.parse(today+'T12:00Z')+86400000).toISOString().slice(0,10);
  const location=(await rows('location')).find(row=>row.type==='cabinet').id;
  const ingredient='Fixture cost rice';
  const product=await rpc('create_normalized_manual_stock',{
    name:ingredient,ean:'',locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',
    packSize:500,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''
  });
  const mealId=randomUUID(), name='Fixture cost meal';
  await rpc('create_normalized_freezer_batch',{meal:{id:mealId,name,date:today,portions:5,small:0,
    location:'Großer Gefrierschrank',box:'',category:'',photoPath:'',pdfPath:'',recipeUrl:'',recipeText:'',
    ingredients:[],recipeServings:4,recipeSteps:['Cook rice.'],
    recipeIngredients:[{name:ingredient,qty:500,unit:'g',productId:product.productId,stockId:product.stockId}]}},mealId);
  await rpc('set_normalized_dated_meal_plan',{date:tomorrow,mealId,portions:2,expected:null});
  await signIn(page,a);
  await nav(page,'Rezepte');
  const recipe=page.locator('.recipe-library-row').filter({hasText:name});
  await expect(recipe).toBeVisible();
  await expect(recipe.locator('.recipe-cost')).toHaveCount(0);
  await nav(page,'Übersicht');
  const day=page.locator('.plan-card[data-date="'+tomorrow+'"]');
  await expect(day).toContainText(name);
  await expect(day.getByText('2 Portionen',{exact:true})).toBeVisible();
  await expect(day.locator('.recipe-cost')).toHaveCount(0);
  await expect(day.getByRole('button',{name:/^Ändern –/u})).toBeEnabled();
  await expect(day.getByRole('button',{name:/^Entfernen –/u})).toBeEnabled();
  await nav(page,'Ausgaben');
  const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
  await button(page,'Einkauf erfassen').click();
  const form=page.locator('form').filter({has:button(page,'Einkauf speichern')});
  await form.getByLabel('Beschreibung',{exact:true}).fill(ingredient);
  await form.getByLabel('Betrag (€)',{exact:true}).fill('4.00');
  await form.getByRole('combobox',{name:'Zuordnung',exact:true}).selectOption('existing');
  await form.getByRole('combobox',{name:'Produkt',exact:true}).selectOption(product.productId);
  await form.getByRole('combobox',{name:'Lagerort',exact:true}).selectOption(location);
  await button(form,'Einkauf speichern').click();
  await expect.poll(async()=>(await rows('purchase')).map(p=>p.totalCents)).toEqual([400]);
  const stock=await rows('stock'), purchases=await rows('purchase');
  await nav(page,'Rezepte');
  await expect(recipe).toContainText(/Geschätzt 1,00\s*€ pro Portion/u);
  await recipe.click();
  const detail=page.getByRole('article',{name:'Rezeptdetails'});
  await expect(detail).toContainText(/Geschätzt 4,00\s*€ für 4/u);
  await nav(page,'Übersicht');
  await expect(day).toContainText(/Geschätzt 1,00\s*€ pro Portion/u);
  await expect(day).toContainText(/Geschätzt 2,00\s*€ für 2/u);
  await expect.poll(()=>day.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await rows('stock')).toEqual(stock);
  expect(await rows('purchase')).toEqual(purchases);
  expect((await rows('meal')).find(m=>m.id===mealId).portions).toBe(5);
  await nav(page,'Ausgaben');
  const row=page.getByRole('table',{name:'Erfasste Einkäufe'}).getByRole('row').filter({hasText:/4,00\s*€/u});
  await expect(row).toHaveCount(1);
  await button(row,'Fehlerhaften Einkauf stornieren').click();
  await button(page.getByRole('form',{name:'Fehlerhaften Einkauf stornieren'}),'Nur Ausgabe stornieren').click();
  await expect(row.getByRole('status')).toHaveText('Storniert');
  await nav(page,'Rezepte');
  await expect(recipe).toHaveCount(1);
  // The selected detail remains open on mobile after navigation. Verify it
  // as well, then explicitly return to the list before asserting visibility.
  if (await detail.isVisible()) {
    await expect(detail).toContainText(name);
    await expect(detail.locator('.recipe-cost')).toHaveCount(0);
    const back=detail.locator('.recipe-library-back');
    if (await back.isVisible()) await back.click();
  }
  await expect(recipe).toBeVisible();
  await expect(recipe.locator('.recipe-cost')).toHaveCount(0);
  await nav(page,'Übersicht');
  await expect(day).toContainText(name);
  await expect(day.locator('.recipe-cost')).toHaveCount(0);
  // The missing estimate does not clutter list/plan, but the recipe detail
  // offers a deliberate, collapsed diagnostic. Then register a usual price
  // through Offers with no new purchase, and verify recipe + planned portions.
  await nav(page,'Rezepte');
  if (!(await detail.isVisible())) await recipe.click();
  const calculation=detail.locator('.recipe-cost-diagnostics');
  await expect(calculation).not.toHaveAttribute('open','');
  await calculation.getByText('Preis pro Portion berechnen',{exact:true}).click();
  await expect(calculation.getByText('Passender Preis fehlt',{exact:true})).toBeVisible();
  await nav(page,'Angebote');
  await button(page,'Produkt').click();
  await page.getByLabel('Vorhandenem Produkt einen Referenzpreis geben').selectOption(product.productId);
  await page.getByLabel('Üblicher Preis (€)',{exact:true}).fill('6.00');
  await button(page,'Speichern').click();
  await expect.poll(async()=>{
    const {data,error}=await a.client.from('normalized_catalog_offers').select('data').eq('household_id',shared.id).eq('product_id',product.productId).maybeSingle();
    if(error) throw error;return data?.data?.usualCents;
  }).toBe(600);
  await nav(page,'Rezepte');
  if (!(await detail.isVisible())) await recipe.click();
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 1,50\s*€ pro Portion/u);
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 6,00\s*€ für 4/u);
  await expect(detail.locator('.recipe-cost-diagnostics')).toHaveCount(0);
  await nav(page,'Übersicht');
  await expect(day.locator('.recipe-cost')).toContainText(/Geschätzt 1,50\s*€ pro Portion/u);
  await expect(day.locator('.recipe-cost')).toContainText(/Geschätzt 3,00\s*€ für 2/u);
  expect(await rows('stock')).toEqual(stock);
  expect(await rows('purchase')).toEqual(purchases);
});
