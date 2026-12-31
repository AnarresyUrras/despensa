import {randomUUID} from 'node:crypto';
import {test,expect,signIn,nav} from './fixture.mjs';
import {prepareFlyerForm,syntheticFlyer} from '../fixtures/flyer.mjs';
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
test('authenticated V2 compares a reviewed flyer against selected paid history and never writes an offer, purchase or stock',async({page,ownerHousehold:{a,shared},request})=>{
 test.setTimeout(150000);
 const manifest=await request.get('/paddle-ocr/manifest.json');expect(manifest.ok()&&(await manifest.json()).available).toBe(true);
 const rows=async()=>{
   const result=await a.client.from('household_items').select('id,data,kind').eq('household_id',shared.id).in('kind',['purchase','stock','log','product']).order('id');
   expect(result.error).toBeNull();return result.data;
 };
 const places=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind','location');expect(places.error).toBeNull();
 const location=places.data.find(row=>row.data.type==='cabinet').data;
 const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin'}).format(new Date()),id='product-'+randomUUID(),purchaseId=randomUUID();
 const receipt=await a.client.rpc('register_normalized_purchase',{p_household_id:shared.id,p_operation_id:purchaseId,p_purchase:{
   id:purchaseId,date,store:'Fixture receipt market',retailerId:'retailer-'+randomUUID(),createRetailer:true,currency:'EUR',totalCents:200,couponCents:0,
   newProducts:[{id,name:'Fixture milk',categoryId:null,ean:'',stockUnit:'packages'}],
   lines:[{id:'line-1',description:'Fixture milk',productId:id,locationId:location.id,packageCount:1,packSize:500,packUnit:'ml',amountCents:200,onOffer:null}]
 }});
 expect(receipt.error).toBeNull();
 const before=await rows();
 await signIn(page,a);await nav(page,'Angebote');
 await expect(page.locator('.ux07-product-list').getByRole('button',{name:/Fixture milk/})).toBeVisible();
 const panel=page.getByRole('region',{name:'Prospekte prüfen (Pilot)',exact:true});
 await button(panel,'Prospekte prüfen (Pilot)').click();await prepareFlyerForm(panel,await syntheticFlyer(page),date);
 await button(panel,'Prospekt lesen').click();
 await expect(panel.locator('.flyer-candidate')).not.toHaveCount(0,{timeout:110000});
 const row=panel.locator('.flyer-candidate').first();await row.locator('summary').click();
 await row.getByLabel('Produktbezeichnung',{exact:true}).fill('Fixture milk');
 await row.getByLabel('Packungspreis (€)',{exact:true}).fill('0,99');
 await row.getByLabel('Packungsmenge',{exact:true}).fill('500');await row.getByLabel('Einheit',{exact:true}).selectOption('ml');
 await row.getByLabel('Preisbedingung',{exact:true}).selectOption('unconditional');await row.getByRole('checkbox').check();
 await button(row,'Geprüftes Angebot vergleichen').click();
 await expect(row.getByRole('status')).toContainText('Kein bestätigter Vergleichspreis im gleichen Verkaufskanal');
 const purchase=row.getByRole('checkbox',{name:/Fixture receipt market/u});await expect(purchase).toBeVisible();await purchase.check();
 await expect(row.getByRole('status')).toContainText(/50,5% günstiger als 4,00/u);
 expect(await rows()).toEqual(before);
 await button(panel,'Prospektprüfung schließen').click();expect(await rows()).toEqual(before);
});
