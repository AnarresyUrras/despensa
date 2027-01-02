import { revealCompleted } from '../shopping-disclosure.mjs';
import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const recipeContent = recipes => recipes.map(({ shoppingIntents: _shoppingIntents, ...meal }) => ({
  ...meal, ...(meal.recipeIngredients ? {recipeIngredients:meal.recipeIngredients.map(({shoppingIngredientId: _id,...ingredient})=>ingredient)} : {})
}));
const button = (root, name) => root.getByRole('button', { name, exact: true });
const rpc = async (client, hid, action, payload, operation = randomUUID()) => {
  const { data, error } = await client.rpc(action, { p_household_id: hid, p_operation_id: operation, p_payload: payload });
  expect(error, action).toBeNull();
  return data;
};
const rows = async (client, hid, kind) => {
  const { data, error } = await client.from('household_items').select('id,data').eq('household_id', hid).eq('kind', kind).order('id');
  expect(error).toBeNull();
  return data.map(row => row.data);
};

test('recommendations react to real peer stock changes, confirm one physical shortage and preserve recipe and stock', async ({ page, browser, households }, testInfo) => {
  const { a, b, c, shared } = households, hid = shared.id;
  const name = 'Fixture recommendation rice', recipeName = 'Fixture recommendation risotto';
  const locationOp = randomUUID();
  await rpc(a.client, hid, 'manage_normalized_pantry_location', { mode: 'create', name: 'Fixture recommendation shelf' }, locationOp);
  const stock = await rpc(a.client, hid, 'create_normalized_manual_stock', {
    name, ean: '', locationId: 'loc-' + locationOp, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 500, packUnit: 'g', closed: 2, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
  });
  const mealId = randomUUID();
  await rpc(a.client, hid, 'mutate_normalized_recipe', { id: mealId, expected: null, changes: { name: recipeName,
    ingredients: [], recipeServings: 2, recipeSteps: ['Cook the fixture rice.'],
    recipeIngredients: [{ name, qty: 250, unit: 'g', productId: stock.productId, stockId: stock.stockId },
      { name, qty: 250, unit: 'g', productId: stock.productId, stockId: stock.stockId }]
  } }, mealId);
  const recipeBefore = await rows(a.client, hid, 'meal');
  const purchaseBefore = await rows(a.client, hid, 'purchase');
  const openRecommendation = async () => {
    await nav(page, 'Rezepte');
    await button(page, 'Was kann ich kochen?').click();
    await page.getByLabel('Gewünschte Portionen').fill('4');
    await page.getByRole('button', { name: new RegExp(recipeName) }).click();
  };
  await signIn(page, a);
  await openRecommendation();
  const recommendation = page.getByRole('region', { name: 'Vorratsempfehlung' });
  await expect(recommendation.getByText('Alle Mengen verfügbar')).toBeVisible();
  const navigations = [];
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin, locale: 'de-DE' });
  try {
    const peer = await peerContext.newPage();
    await signIn(peer, b);
    await nav(peer, 'Vorrat');
    const shelf = button(peer, 'Lagerort Fixture recommendation shelf');
    await expect(shelf).toBeVisible();
    if (await shelf.getAttribute('aria-expanded') === 'false') await shelf.click();
    await button(peer, 'Geschlossene Packung verbrauchen: ' + name).click();
    await expect(recommendation.getByText('Fehlt: 500 g')).toBeVisible({ timeout: 15_000 });
    expect(navigations).toEqual([]);
    const stockBefore = await rows(a.client, hid, 'stock');
    expect(stockBefore).toEqual([expect.objectContaining({ closed: 1 })]);
    await nav(peer, 'Einkaufsliste');
    const peerNavigations = [];
    peer.on('framenavigated', frame => { if (frame === peer.mainFrame()) peerNavigations.push(frame.url()); });
    const shoppingRow = peer.locator('.shopping-row').filter({ has: peer.getByText('500 g '+name,{exact:true}) });
    await expect(shoppingRow).toHaveCount(0);

    page.once('dialog', dialog => dialog.dismiss());
    await button(recommendation, 'Fehlmengen übernehmen').click();
    expect(await rows(a.client, hid, 'shopping')).toEqual([]);
    page.once('dialog', dialog => dialog.accept());
    await button(recommendation, 'Fehlmengen übernehmen').click();
    await expect.poll(() => rows(a.client, hid, 'shopping')).toEqual([
      expect.objectContaining({ name, qty: 500, unit: 'g', done: false })
    ]);
    // Recipe shortages remain live while a shared cart check is recorded.
    await expect(shoppingRow).toHaveCount(1, { timeout: 15_000 });
    await expect(shoppingRow.getByText('500 g ' + name, { exact: true })).toBeVisible();
    await expect(shoppingRow.getByText('Aus Rezept hinzugefügt', { exact: true })).toBeVisible();
    await expect(button(shoppingRow, name + ' abhaken')).toBeEnabled();
    await button(shoppingRow,name+' abhaken').click();
    await revealCompleted(peer);
    await expect(button(shoppingRow,name+' abhaken aufheben')).toBeEnabled();
    await expect.poll(()=>rows(a.client,hid,'shopping')).toEqual([expect.objectContaining({name,qty:500,done:false,cartChecked:true})]);
    await expect(shoppingRow.getByText('Im Einkaufswagen',{exact:true})).toBeVisible();
    await peer.getByRole('textbox',{name:'Produkt hinzufügen',exact:true}).fill('Fixture cleanup only');
    await button(peer,'Hinzufügen').click();
    await button(peer,'Fixture cleanup only abhaken').click();
    await expect(button(peer,'Fixture cleanup only abhaken aufheben')).toBeEnabled();
    peer.once('dialog',dialog=>dialog.accept());
    await button(peer,'Erledigtes aufräumen (1)').click();
    await expect(button(peer,'Fixture cleanup only abhaken aufheben')).toHaveCount(0);
    await revealCompleted(peer);
    await expect(button(shoppingRow,name+' abhaken aufheben')).toBeEnabled();

    await expect(button(shoppingRow, 'Kauf erfassen')).toBeEnabled({ timeout: 15_000 });
    expect(peerNavigations).toEqual([]);

    // A compatible pack may cover the recorded 500 g, but a review is not a
    // purchase until confirmed. Cancel it and retain the same one shared row.
    await button(shoppingRow, 'Kauf erfassen').click();
    const purchaseReview = peer.getByRole('form', { name: 'Manuellen Einkauf erfassen' });
    await purchaseReview.getByRole('combobox', { name: 'Produkt im Vorrat', exact: true }).selectOption(stock.stockId);
    await purchaseReview.getByLabel('Gekaufte Einheiten (Packungen)', { exact: true }).fill('1');
    await expect(purchaseReview.getByText('Der Listeneintrag wird entfernt.', { exact: true })).toBeVisible();
    await expect(button(purchaseReview, 'Einkauf bestätigen')).toBeEnabled();
    await button(purchaseReview, 'Abbrechen').click();
    await expect(purchaseReview).toHaveCount(0);
    await expect(shoppingRow.getByText('500 g ' + name, { exact: true })).toBeVisible();
    await peer.reload();
    await nav(peer, 'Einkaufsliste');
    await expect(shoppingRow).toHaveCount(1);
    await revealCompleted(peer);
    await expect(button(shoppingRow,name+' abhaken aufheben')).toBeEnabled();
    await button(shoppingRow,name+' abhaken aufheben').click();
    await expect(button(shoppingRow,name+' abhaken')).toBeEnabled();
    await expect(shoppingRow.getByText('500 g ' + name, { exact: true })).toBeVisible();
    await expect(button(shoppingRow, 'Kauf erfassen')).toBeEnabled();
    await expect(button(recommendation, 'Fehlmengen übernehmen')).toHaveCount(0);
    expect(await rows(c.client, hid, 'shopping')).toEqual([]);
    expect(await rows(c.client, hid, 'meal')).toEqual([]);
    expect(await rows(a.client, hid, 'stock')).toEqual(stockBefore);
    expect(recipeContent(await rows(a.client,hid,'meal'))).toEqual(recipeContent(recipeBefore));
    expect(await rows(a.client, hid, 'purchase')).toEqual(purchaseBefore);

    // Reopening retains one shared shopping row; the normal planning action
    // writes a cooking slot only, and the scaled preview is not a stock mutation.
    await page.reload();
    await openRecommendation();
    await expect(button(recommendation, 'Fehlmengen übernehmen')).toHaveCount(0);
    const plansBefore = await rows(a.client, hid, 'plan');
    await button(page, 'Kochen planen').click();
    const cookingPlan = page.getByRole('region', { name: 'Kochsitzung auswählen', exact: true });
    await expect(cookingPlan).toBeVisible();
    expect(await rows(a.client, hid, 'plan')).toEqual(plansBefore);
    await button(cookingPlan, 'Kochsitzung 1 – frei').click();
    await expect.poll(() => rows(a.client, hid, 'cook')).toEqual([expect.objectContaining({ mealId, slot: 1 })]);
    expect(await rows(a.client, hid, 'plan')).toEqual(plansBefore);
    expect(await rows(a.client, hid, 'stock')).toEqual(stockBefore);
    expect(await rows(a.client, hid, 'shopping')).toHaveLength(1);
    expect(recipeContent(await rows(a.client,hid,'meal'))).toEqual(recipeContent(recipeBefore));
    await button(shoppingRow,name+' abhaken').click();
    await revealCompleted(peer);
    await expect(button(shoppingRow,name+' abhaken aufheben')).toBeEnabled();
    await button(shoppingRow,'Kauf erfassen').click();
    await purchaseReview.getByRole('combobox',{name:'Produkt im Vorrat',exact:true}).selectOption(stock.stockId);
    await purchaseReview.getByLabel('Gekaufte Einheiten (Packungen)',{exact:true}).fill('1');
    await button(purchaseReview,'Einkauf bestätigen').click();
    await expect.poll(()=>rows(a.client,hid,'shopping')).toEqual([]);
    await expect.poll(()=>rows(a.client,hid,'stock')).toEqual([expect.objectContaining({closed:2})]);
    if (testInfo.project.name.includes('mobile')) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  } finally { await peerContext.close(); }
});

test('linked shopping tracks zero-shortage target, new unmet ingredients, rename and decrease without altering other purchases', async ({page,browser,households}) => {
  const {a,b,c,shared}=households, hid=shared.id;
  const name='Fixture target beans', rice='Fixture target rice', recipeName='Fixture linked target recipe';
  const locationOp=randomUUID();
  await rpc(a.client,hid,'manage_normalized_pantry_location',{mode:'create',name:'Fixture target shelf'},locationOp);
  const stock=await rpc(a.client,hid,'create_normalized_manual_stock',{
    name,ean:'',locationId:'loc-'+locationOp,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',
    packSize:500,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''
  });
  const mealId=randomUUID();
  await rpc(a.client,hid,'mutate_normalized_recipe',{id:mealId,expected:null,changes:{name:recipeName,
    ingredients:[],recipeServings:2,recipeSteps:['Cook.'],recipeIngredients:[{name,qty:400,unit:'g',productId:stock.productId}]}},mealId);
  await signIn(page,a);
  await nav(page,'Einkaufsliste');
  await page.getByRole('textbox',{name:'Produkt hinzufügen',exact:true}).fill('Fixture manual tea');
  await button(page,'Hinzufügen').click();
  await expect(button(page,'Fixture manual tea abhaken')).toBeEnabled();
  const manualBefore=await rows(a.client,hid,'shopping');
  const beforeStock=await rows(a.client,hid,'stock'),beforePurchases=await rows(a.client,hid,'purchase');
  const context=await browser.newContext({baseURL:new URL(page.url()).origin,locale:'de-DE'});
  try {
    const peer=await context.newPage();
    await signIn(peer,b);
    await nav(peer,'Einkaufsliste');
    await nav(page,'Rezepte');
    await button(page,'Was kann ich kochen?').click();
    await page.getByLabel('Gewünschte Portionen').fill('2');
    await page.getByRole('button',{name:new RegExp(recipeName)}).click();
    const rec=page.getByRole('region',{name:'Vorratsempfehlung'});
    await expect(rec.getByText('Alle Mengen verfügbar')).toBeVisible();
    page.once('dialog',dialog=>dialog.accept());
    await button(rec,'Fehlmengen übernehmen').click();
    await expect.poll(async()=> (await rows(a.client,hid,'meal'))[0]?.shoppingIntents).toEqual([{id:'recommendation',targetServings:2}]);
    expect(await rows(a.client,hid,'shopping')).toEqual(manualBefore);

    // Mobile detail hides the recommendation list until the back button is
    // clicked. Wait for the acknowledged UI, not just the committed DB row.
    const back=button(page,'Alle Rezepte');
    const desiredPortions=page.getByLabel('Gewünschte Portionen');
    const showRecommendationFilters=async()=>{
      if(page.viewportSize().width<768){
        await expect(back).toBeVisible();
        await back.click();
      }
      await expect(desiredPortions).toBeVisible();
    };
    await expect(rec.getByText('Portionsziel auf der Einkaufsliste: 2',{exact:true})).toBeVisible();
    await expect(button(rec,'Einkaufsverknüpfung aufheben')).toBeEnabled();
    await showRecommendationFilters();
    await desiredPortions.fill('8');
    await page.getByRole('button',{name:new RegExp(recipeName)}).click();
    await expect(rec.getByText('Fehlt: 1.100 g')).toBeVisible();
    page.once('dialog',dialog=>dialog.accept());
    await button(rec,'Einkaufsliste aktualisieren').click();
    await expect.poll(async()=> (await rows(a.client,hid,'shopping')).filter(row=>row.recipeLink)).toEqual([expect.objectContaining({name,qty:1100,recipeLink:expect.objectContaining({recipeId:mealId,targetServings:8})})]);
    await expect(peer.getByText('1100 g '+name,{exact:true})).toBeVisible({timeout:15000});
    const oldId=(await rows(a.client,hid,'shopping')).find(row=>row.recipeLink).id;
    await button(peer,name+' abhaken').click();
    await revealCompleted(peer);
    await expect(button(peer,name+' abhaken aufheben')).toBeEnabled();
    await expect.poll(async()=> (await rows(a.client,hid,'shopping')).find(row=>row.id===oldId)?.cartChecked).toBe(true);
    await peer.reload();await nav(peer,'Einkaufsliste');
    await revealCompleted(peer);
    await expect(button(peer,name+' abhaken aufheben')).toBeEnabled();

    // A cost-only preference must not reset the already checked linked row.
    const shoppingBeforeCost=await rows(a.client,hid,'shopping');
    const recipeBeforeCost=(await rows(a.client,hid,'meal')).find(row=>row.id===mealId);
    const details=page.getByRole('article',{name:'Rezeptdetails'});
    await details.getByText('Preis pro Portion berechnen',{exact:true}).click();
    await details.getByRole('button',{name:'Preisberechnung: Zutat 1 ignorieren – '+name}).click();
    await expect.poll(async()=> (await rows(a.client,hid,'meal')).find(row=>row.id===mealId)).toEqual({
      ...recipeBeforeCost,recipeIngredients:recipeBeforeCost.recipeIngredients.map((item,index)=>index===0?{...item,ignoreCost:true}:item)
    });
    expect(await rows(a.client,hid,'shopping')).toEqual(shoppingBeforeCost);
    await expect(button(peer,name+' abhaken aufheben')).toBeEnabled();

    // Editing the actual recipe persists identity and recalculates the saved
    // target. Adding a second ingredient creates a new linked requirement.
    await button(page,'Rezept bearbeiten').click();
    await page.locator('.structured-recipe-compact-row').first().getByRole('button',{name:/Zuordnung für Zutat 1:/u}).click();
    await page.getByLabel('Rezeptzutat 1',{exact:true}).fill(name+' renamed');
    await button(page,'Rezeptzutat hinzufügen').click();
    await page.getByLabel('Rezeptzutat 2',{exact:true}).fill(rice);
    await page.getByLabel('Menge der Rezeptzutat 2',{exact:true}).fill('200');
    await page.getByLabel('Einheit der Rezeptzutat 2',{exact:true}).fill('g');
    await button(page,'Speichern').click();
    await expect.poll(async()=> (await rows(a.client,hid,'shopping')).filter(row=>row.recipeLink).map(({name,qty})=>({name,qty})).sort((x,y)=>x.name.localeCompare(y.name))).toEqual([
      {name:name+' renamed',qty:1600},{name:rice,qty:800}
    ].sort((x,y)=>x.name.localeCompare(y.name)));
    expect((await rows(a.client,hid,'shopping')).find(row=>row.name===name+' renamed').id).toBe(oldId);
    expect((await rows(a.client,hid,'shopping')).find(row=>row.id===oldId).cartChecked).toBeUndefined();
    await expect(button(peer,name+' renamed abhaken')).toBeEnabled();
    await expect(peer.getByText('1600 g '+name+' renamed',{exact:true})).toBeVisible({timeout:15000});
    await expect(peer.getByText('1100 g '+name,{exact:true})).toHaveCount(0);
    await expect(page.getByLabel('Rezeptzutat 1',{exact:true})).toBeHidden();
    await expect(button(page,'Rezept bearbeiten')).toBeEnabled();
    // Rename intentionally clears the stock assignment in the editor. Restore
    // the original product name so the normal name resolver can use its stock.
    await button(page,'Rezept bearbeiten').click();
    await page.locator('.structured-recipe-compact-row').first().getByRole('button',{name:/Zuordnung für Zutat 1:/u}).click();
    await page.getByLabel('Rezeptzutat 1',{exact:true}).fill(name);
    await button(page,'Speichern').click();
    await expect.poll(async()=> (await rows(a.client,hid,'shopping')).find(row=>row.id===oldId)?.qty).toBe(1100);
    // Saving is asynchronous: the database can be committed while the
    // editor is still mounted and the mobile back button has not appeared.
    await expect(page.getByLabel('Rezeptzutat 1',{exact:true})).toBeHidden();
    await expect(button(page,'Rezept bearbeiten')).toBeEnabled();
    await showRecommendationFilters();
    await desiredPortions.fill('2');
    await page.getByRole('button',{name:new RegExp(recipeName)}).click();
    page.once('dialog',dialog=>dialog.accept());
    await button(rec,'Einkaufsliste aktualisieren').click();
    await expect.poll(async()=> (await rows(a.client,hid,'shopping')).filter(row=>row.recipeLink)).toEqual([expect.objectContaining({name:rice,qty:200})]);
    await expect(peer.getByText('1100 g '+name,{exact:true})).toHaveCount(0);
    await expect(peer.getByText('200 g '+rice,{exact:true})).toBeVisible();
    expect((await rows(a.client,hid,'shopping')).filter(row=>!row.recipeLink)).toEqual(manualBefore);
    expect(await rows(a.client,hid,'stock')).toEqual(beforeStock);
    expect(await rows(a.client,hid,'purchase')).toEqual(beforePurchases);
    expect(await rows(c.client,hid,'shopping')).toEqual([]);
  } finally {await context.close();}
});

test('a fully stocked planned cooking slot tracks all ingredients and saved recipe portions recalculate its shopping target', async ({page,ownerHousehold:households}) => {
  const {a,shared}=households,hid=shared.id, name='Fixture planned beans',recipeName='Fixture covered cooking slot';
  const locationOp=randomUUID();
  await rpc(a.client,hid,'manage_normalized_pantry_location',{mode:'create',name:'Fixture planned target shelf'},locationOp);
  const stock=await rpc(a.client,hid,'create_normalized_manual_stock',{
    name,ean:'',locationId:'loc-'+locationOp,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',
    packSize:500,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''
  });
  const mealId=randomUUID();
  await rpc(a.client,hid,'mutate_normalized_recipe',{id:mealId,expected:null,changes:{name:recipeName,
    ingredients:[],recipeServings:2,recipeSteps:['Cook.'],recipeIngredients:[{name,qty:400,unit:'g',productId:stock.productId}]}},mealId);
  await rpc(a.client,hid,'set_normalized_cooking_slot',{slot:1,mealId,expected:null});
  const beforeStock=await rows(a.client,hid,'stock');
  await signIn(page,a);
  const slot=page.getByRole('article',{name:'Kochen 1',exact:true});
  await button(slot,'Zutaten und Vorrat').click();
  page.once('dialog',dialog=>dialog.accept());
  await button(slot,'Kochsession mit Einkaufsliste verknüpfen').click();
  await expect(button(slot,'Kochsession mit Einkaufsliste verknüpft')).toBeDisabled();
  expect(await rows(a.client,hid,'shopping')).toEqual([]);

  async function setPortions(value) {
    await nav(page,'Rezepte');
    await page.getByRole('button',{name:new RegExp(recipeName)}).click();
    await button(page,'Rezept bearbeiten').click();
    await page.getByLabel('Rezept ergibt (Portionen)',{exact:true}).fill(String(value));
    await button(page,'Speichern').click();
    await expect.poll(async()=> (await rows(a.client,hid,'meal'))[0]?.recipeServings).toBe(value);
  }
  await setPortions(8);
  await expect.poll(()=>rows(a.client,hid,'shopping')).toEqual([expect.objectContaining({name,qty:1100,
    recipeLink:expect.objectContaining({recipeId:mealId,targetServings:8})})]);
  await page.reload();
  await nav(page,'Einkaufsliste');
  await expect(page.getByText('1100 g '+name,{exact:true})).toBeVisible();
  await setPortions(2);
  await expect.poll(()=>rows(a.client,hid,'shopping')).toEqual([]);
  expect(await rows(a.client,hid,'stock')).toEqual(beforeStock);
  expect(await rows(a.client,hid,'purchase')).toEqual([]);
});
