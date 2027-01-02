import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact:true });
const row = (page, name) => page.locator('.shopping-row').filter({ has: button(page,name+' abhaken') });
const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());

async function list(account, shared, kind) {
  const { data,error } = await account.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);
  expect(error).toBeNull();
  return data.map(value=>value.data);
}
async function rpc(account, shared, action, payload, operationId=randomUUID()) {
  return account.client.rpc(action,{p_household_id:shared.id,p_operation_id:operationId,p_payload:payload});
}
async function plans(account, shared) {
  const { data,error }=await account.client.from('normalized_shopping_recommendations').select('shopping_id,data').eq('household_id',shared.id);
  expect(error).toBeNull();
  return data;
}

test('compares real v2 historical prices, confirms selected proposals, preserves shopping and rejects a concurrent edit', async ({page, households:{a,b,c,shared},browser})=>{
  const products=[
    {name:'Fixture optimizer rice', prices:[100,300]},
    {name:'Fixture optimizer beans', prices:[400,100]}
  ];
  for (const {name,prices} of products) {
    const id='product-'+randomUUID();
    const product={id,name,ean:'',categoryId:null,defaultLocationId:null,stockUnit:'packages',packSize:500,packUnit:'g'};
    const offer={usualCents:500,targetCents:200,observations:['Fixture A','Fixture B'].map((shop,index)=>({
      id:randomUUID(),date:today(),shop,amountCents:prices[index],size:500,unit:'g'
    }))};
    expect((await rpc(a,shared,'mutate_normalized_catalog_offer',{id,expectedProduct:null,expectedOffer:null,product,offer})).error).toBeNull();
  }
  await signIn(page,a);
  await nav(page,'Einkaufsliste');
  for(const {name} of products) {
    await page.getByRole('textbox',{name:'Produkt hinzufügen',exact:true}).fill(name);
    await button(page,'Hinzufügen').click();
    await expect(button(page,name+' abhaken')).toBeEnabled();
  }
  const shopping=await list(a,shared,'shopping');
  const stock=await list(a,shared,'stock');
  const purchases=await list(a,shared,'purchase');
  await page.getByText('Einkauf planen',{exact:true}).click();
  await page.getByText('Einkauf vergleichen',{exact:true}).click();
  await page.getByLabel('Kosten je zusätzlichem Geschäft (€)',{exact:true}).fill('1.00');
  const multi=page.getByRole('region',{name:'Mehrere Geschäfte',exact:true});
  await expect(multi).toContainText(/3,00\s*€/u);
  await button(multi,'Vorgeschlagene Zuordnung prüfen').click();
  const confirm=page.getByRole('region',{name:'Einkaufsplan bestätigen',exact:true});
  await expect(confirm.getByRole('checkbox')).toHaveCount(2);
  await confirm.getByRole('checkbox',{name:/beans/u}).uncheck();
  await button(confirm,'Auswahl auf Liste übernehmen').click();
  const rice=shopping.find(item=>item.name===products[0].name);
  await expect.poll(async()=>await plans(a,shared),{timeout:15000}).toEqual([
    expect.objectContaining({shopping_id:rice.id,data:expect.objectContaining({shop:'Fixture A',packages:1,estimatedCents:100,shopping:rice})})
  ]);
  await expect(row(page,rice.name)).toContainText('Vorschlag: Fixture A');
  expect(await list(a,shared,'shopping')).toEqual(shopping);
  expect(await list(a,shared,'stock')).toEqual(stock);
  expect(await list(a,shared,'purchase')).toEqual(purchases);
  expect(await plans(c,shared)).toEqual([]);
  const stored=(await plans(a,shared))[0].data;

  await page.reload();
  await nav(page,'Einkaufsliste');
  await expect(row(page,rice.name)).toContainText('Vorschlag: Fixture A');
  const peer=await browser.newContext({baseURL:new URL(page.url()).origin,locale:'de-DE',timezoneId:'Europe/Berlin',serviceWorkers:'block'});
  try {
    const peerPage=await peer.newPage();
    await signIn(peerPage,b);
    await nav(peerPage,'Einkaufsliste');
    await expect(row(peerPage,rice.name)).toContainText('Vorschlag: Fixture A');
    await button(row(peerPage,rice.name),rice.name+' Menge erhöhen').click();
    await expect.poll(async()=>(await list(a,shared,'shopping')).find(item=>item.id===rice.id)?.qty).toBe(2);
    await expect(row(peerPage,rice.name)).not.toContainText('Vorschlag: Fixture A');
  } finally { await peer.close(); }

  const stale={entries:[{id:rice.id,expected:rice,expectedPlan:stored,plan:stored}]};
  const denied=await rpc(a,shared,'set_normalized_shopping_recommendations',stale);
  expect(denied.error?.code).toBe('PT409');
  await expect(row(page,rice.name)).toBeVisible();
  await expect(row(page,rice.name)).not.toContainText('Vorschlag: Fixture A',{timeout:15000});
  expect(await list(a,shared,'stock')).toEqual(stock);
  expect(await list(a,shared,'purchase')).toEqual(purchases);
  expect(await plans(a,shared)).toHaveLength(1);
});

test('forecasts the next confirmed shop from an active promotion without booking expenditure',async({page,ownerHousehold:{a,shared}})=>{
  const id='product-'+randomUUID();
  const product={id,name:'Fixture forecast rice',ean:'',categoryId:null,defaultLocationId:null,stockUnit:'packages',packSize:500,packUnit:'g'};
  const offer={usualCents:500,targetCents:200,observations:[{id:randomUUID(),date:today(),shop:'Fixture market',amountCents:100,size:500,unit:'g'}]};
  expect((await rpc(a,shared,'mutate_normalized_catalog_offer',{id,expectedProduct:null,expectedOffer:null,product,offer})).error).toBeNull();
  const promoId=randomUUID();
  const promo={productId:id,date:today(),validFrom:today(),validUntil:today(),active:true,source:'Fixture flyer',
    shop:'Fixture market',amountCents:125,size:500,unit:'g'};
  expect((await a.client.rpc('save_active_promotion',{p_household_id:shared.id,p_id:promoId,p_expected_revision:0,p_data:promo})).error).toBeNull();
  expect((await rpc(a,shared,'add_promotion_to_shopping',{id:promoId,revision:1,packages:2})).error).toBeNull();
  const budget={monthly:{[today().slice(0,7)]:1000},mealCents:null,basket:[],waste:[],classification:{categories:{},expenses:{}}};
  expect((await a.client.rpc('save_household_food_budget',{p_household_id:shared.id,p_expected_revision:0,p_settings:budget})).error).toBeNull();
  await signIn(page,a);
  await nav(page,'Einkaufsliste');
  await page.getByText('Einkauf planen',{exact:true}).click();
  const panel=page.getByRole('region',{name:'Nächster Einkauf',exact:true});
  await expect(panel.locator('.shopping-forecast-total')).toContainText(/2,50\s*€/u);
  await expect(panel).toContainText('Keine vollständige Prognose');
  await panel.getByText('Geschäfte und Preisquellen',{exact:true}).click();
  await expect(panel).toContainText(/Gültiges Angebot bis/u);
  await expect(panel).toContainText('2 × 500 g');
  await expect.poll(()=>panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await button(panel,'Zu den Ausgaben').click();
  await expect(button(page,'Analyse')).toHaveAttribute('aria-pressed','true');
  await expect(panel.locator('.shopping-forecast-total')).toContainText(/2,50\s*€/u);
  await button(panel,'Zur Einkaufsliste').click();
  await page.getByText('Einkauf planen',{exact:true}).click();
  await button(page,product.name+' abhaken').click();
  await expect(panel).toContainText('Keine offenen bestätigten Einkaufsartikel.');
  await expect(panel).toContainText(/Voraussichtlich verbleibend:\s*10,00\s*€/u);
  expect(await list(a,shared,'purchase')).toEqual([]);
  expect(await list(a,shared,'stock')).toEqual([]);
  await button(panel,'Zu den Ausgaben').click();
  await button(page,'Vorheriger Monat').click();
  await expect(panel).toContainText('Eine Budgetprognose ist nur für den laufenden Monat verfügbar.');
});
