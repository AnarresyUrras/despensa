import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const day = delta => new Intl.DateTimeFormat('en-CA', { timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit' }).format(new Date(Date.now()+delta*86400000));
async function rows(query) {
  const {data,error}=await query; expect(error).toBeNull(); return data;
}
async function rpc(client,name,args) {
  const {data,error}=await client.rpc(name,args); expect(error,name).toBeNull(); return data;
}

test('authenticated V2 promotions remain scoped and date-bound, use explicit package counts and never create purchases',async({page,households})=>{
  const {a,b,c,shared}=households;
  const hid=shared.id;
  const product={id:'product-'+randomUUID(),name:'Aktions-Test-Reis',ean:'',categoryId:null,
    defaultLocationId:null,stockUnit:'packages',packSize:500,packUnit:'g'};
  const price={usualCents:300,targetCents:150,observations:[{id:randomUUID(),date:day(0),shop:'Historischer Markt',amountCents:100,size:500,unit:'g'}]};
  await rpc(a.client,'mutate_normalized_catalog_offer',{p_household_id:hid,p_operation_id:randomUUID(),
    p_payload:{id:product.id,expectedProduct:null,expectedOffer:null,product,offer:price}});
  const before=await rows(a.client.from('household_items').select('id,data').eq('household_id',hid).in('kind',['purchase','stock','log']).order('id'));
  await page.setViewportSize({width:390,height:844});
  await signIn(page,a);
  await nav(page,'Angebote');
  await page.getByRole('button',{name:'Aktuelle Angebote',exact:true}).click();
  const promotions=page.getByRole('region',{name:'Aktuelle Aktionen'});
  await expect(promotions.getByRole('button',{name:'Aktion erfassen'})).toBeEnabled();
  await promotions.getByRole('button',{name:'Aktion erfassen'}).click();
  const form=promotions.locator('form.promotion-form');
  await form.getByRole('combobox',{name:'Produkt',exact:true}).selectOption(product.id);
  await form.getByLabel('Markt',{exact:true}).fill('Aktionsmarkt');
  await form.getByLabel('Packungspreis (€)').fill('1,25');
  await form.getByLabel('Packungsmenge').fill('0.5');
  await form.getByRole('combobox',{name:'Einheit',exact:true}).selectOption('kg');
  await expect(form.getByText(/Vergleichspreis: 2,50\s*€\/kg/u)).toBeVisible();
  await form.getByLabel('Gültig bis').fill(day(4));
  await form.getByLabel('Quelle (z. B. Prospekt oder Regal)').fill('Fiktiver Prospekt');
  await form.getByRole('button',{name:'Aktion speichern'}).click();
  const card=promotions.locator('.promotion-card').filter({hasText:product.name});
  await expect(card).toHaveCount(1);
  await expect(card.getByText('Zielpreis erreicht')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const stored=await rows(a.client.from('active_promotions').select('id,revision,data').eq('household_id',hid));
  expect(stored).toHaveLength(1);
  expect(stored[0].data).toMatchObject({productId:product.id,shop:'Aktionsmarkt',amountCents:125,size:500,unit:'g',source:'Fiktiver Prospekt',validUntil:day(4)});
  expect(await rows(b.client.from('active_promotions').select('id,revision,data').eq('household_id',hid))).toEqual(stored);
  expect(await rows(c.client.from('active_promotions').select('id').eq('household_id',hid))).toEqual([]);
  const forbidden=await c.client.rpc('save_active_promotion',{p_household_id:hid,p_id:stored[0].id,p_expected_revision:1,p_data:stored[0].data});
  expect(forbidden.error).not.toBeNull();
  const expiredId=randomUUID();
  await rpc(a.client,'save_active_promotion',{p_household_id:hid,p_id:expiredId,p_expected_revision:0,
    p_data:{...stored[0].data,date:day(-3),validFrom:day(-3),validUntil:day(-1),shop:'Alter Markt'}});
  await page.reload();
  await nav(page,'Angebote');
  await page.getByRole('button',{name:'Aktuelle Angebote',exact:true}).click();
  await expect(promotions.locator('.promotion-card')).toHaveCount(1);
  await promotions.getByRole('combobox',{name:'Ansicht',exact:true}).selectOption('past');
  await expect(promotions.locator('.promotion-card').getByText('Alter Markt',{exact:true})).toBeVisible();
  await expect(promotions.getByRole('button',{name:'Auf die Einkaufsliste'})).toHaveCount(0);
  await promotions.getByRole('combobox',{name:'Ansicht',exact:true}).selectOption('current');
  await card.getByLabel('Packungen').fill('2');
  await card.getByRole('button',{name:'Auf die Einkaufsliste'}).click();
  await expect(card.getByText('Bereits auf der Einkaufsliste')).toBeVisible();
  const shopping=await rows(a.client.from('household_items').select('id,data').eq('household_id',hid).eq('kind','shopping'));
  expect(shopping).toHaveLength(1);
  expect(shopping[0].data).toMatchObject({name:product.name,qty:1000,unit:'g',note:'Aktionsmarkt',done:false});
  const duplicate=await b.client.rpc('add_promotion_to_shopping',{p_household_id:hid,p_operation_id:randomUUID(),
    p_payload:{id:stored[0].id,revision:1,packages:1}});
  expect(duplicate.error?.code).toBe('PT409');
  await nav(page,'Einkaufsliste');
  await expect(page.getByText('Vorgeschlagener Markt der Aktion: Aktionsmarkt')).toBeVisible();
  await nav(page,'Benachrichtigungen');
  const alerts=page.locator('.notification-item[data-category="offer"]');
  await expect(alerts).toHaveCount(1);
  await expect(alerts.getByText(/Aktionsmarkt/u)).toBeVisible();
  await nav(page,'Angebote');
  await page.getByRole('button',{name:'Aktuelle Angebote',exact:true}).click();
  await card.getByRole('button',{name:'Aktion deaktivieren'}).click();
  await expect(promotions.locator('.promotion-card')).toHaveCount(0);
  await nav(page,'Benachrichtigungen');
  await expect(alerts).toHaveCount(0);
  expect(await rows(a.client.from('household_items').select('id,data').eq('household_id',hid).in('kind',['purchase','stock','log']).order('id'))).toEqual(before);
  expect((await rows(a.client.from('normalized_catalog_offers').select('data').eq('household_id',hid).eq('product_id',product.id).single())).data).toEqual(price);
});
