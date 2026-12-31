import {randomUUID} from 'node:crypto';
import {test,expect,signIn,nav} from './fixture.mjs';
import {v2ApiUrl} from './environment.mjs';
import {prepareFlyerForm,syntheticFlyer} from '../fixtures/flyer.mjs';
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
test('authenticated V2 compares a reviewed flyer against corrected paid history, invalidating stale evidence without flyer writes',async({page,ownerHousehold:{a,shared},request})=>{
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
   id:purchaseId,date,store:'Fixture receipt market',retailerId:'retailer-'+randomUUID(),createRetailer:true,currency:'EUR',totalCents:396,couponCents:0,
   newProducts:[{id,name:'Fixture milk',categoryId:null,ean:'',stockUnit:'packages'}],
   lines:[{id:'line-1',description:'Fixture milk',productId:id,locationId:location.id,packageCount:4,packSize:1000,packUnit:'ml',amountCents:396,onOffer:null}]
 }});
 expect(receipt.error).toBeNull();
 const before=await rows();
 await signIn(page,a);await nav(page,'Angebote');
 await expect(page.locator('.ux07-product-list').getByRole('button',{name:/Fixture milk/})).toBeVisible();
 const panel=page.getByRole('region',{name:'Prospekte prüfen (Pilot)',exact:true});
 await button(panel,'Prospekte prüfen (Pilot)').click();await prepareFlyerForm(panel,await syntheticFlyer(page,{quantity:'Je 1 l',price:'1,49'}),date);
 await button(panel,'Prospekt lesen').click();
 await expect(panel.locator('.flyer-candidate')).not.toHaveCount(0,{timeout:110000});
 const row=panel.locator('.flyer-candidate').first();await row.locator('summary').click();
 await row.getByLabel('Produktbezeichnung',{exact:true}).fill('Fixture milk');
 await row.getByLabel('Packungspreis (€)',{exact:true}).fill('1,49');
 await row.getByLabel('Packungsmenge',{exact:true}).fill('1');await row.getByLabel('Einheit',{exact:true}).selectOption('l');
 await row.getByLabel('Preisbedingung',{exact:true}).selectOption('unconditional');await row.getByRole('checkbox').check();
 await button(row,'Geprüftes Angebot vergleichen').click();
 await expect(row.getByRole('status')).toContainText('Kein bestätigter Vergleichspreis im gleichen Verkaufskanal');
 const purchase=row.getByRole('checkbox',{name:/Fixture receipt market/u});await expect(purchase).toBeVisible();await purchase.check();
 await expect(row.getByRole('status')).toContainText('Nicht günstiger als der bestätigte Vergleichspreis');
 expect(await rows()).toEqual(before);

 // The separate, explicitly authorized correction changes the paid package measurement only.
 const detail=page.getByRole('region',{name:'Details: Fixture milk',exact:true});
 await button(detail,'Packungsgrößen früherer Einkäufe korrigieren').click();
 const form=page.getByRole('form',{name:'Packungsgrößen früherer Einkäufe korrigieren',exact:true});
 await form.getByRole('checkbox').check();
 await form.getByLabel('Korrigierte Packungsgröße',{exact:true}).fill('500');
 await expect(form.getByText(/1,98/u)).toBeVisible();
 // Hold the real mutation temporarily to prove the old reference is unavailable in flight.
 const endpoint=new URL('/rest/v1/rpc/correct_normalized_purchase_packages',v2ApiUrl()).href;
 let release,seen=false,heldPayloadMatches=false;
 const held=new Promise(resolve=>{release=resolve;});
 const hold=async route=>{
   if(route.request().method()==='POST'&&!seen){
     const payload=route.request().postDataJSON();
     heldPayloadMatches=payload.p_household_id===shared.id&&payload.p_payload?.purchases?.length===1&&
       payload.p_payload.purchases[0].expected.id===purchaseId&&payload.p_payload.purchases[0].changes?.length===1&&
       payload.p_payload.purchases[0].changes[0].id==='line-1'&&payload.p_payload.purchases[0].changes[0].packSize===500;
     seen=true;await held;
   }
   return route.fallback();
 };
 await page.route(endpoint,hold);
 try {
   await button(form,'Ausgewählte Kaufzeilen korrigieren').click();
   await expect.poll(()=>seen,{timeout:15000}).toBe(true);
   expect(heldPayloadMatches).toBe(true);
   try {await expect(purchase).toHaveCount(0);}
   catch(error) {
     // Diagnostic only: this disposable fixture contains synthetic labels.
     // No credentials, account identifiers, tokens, full payloads or DOM dumps.
     const ui=await panel.evaluate(element=>{
       const guardStates=[];
       // Inspect only the pending flag of the relevant React ancestor hook, never its request.
       const reactKey=Object.keys(element).find(key=>key.startsWith('__reactFiber$'));
       for(let fiber=reactKey?element[reactKey]:null;fiber;fiber=fiber.return){
         for(const candidate of [fiber,fiber.alternate]){
           if(!candidate)continue;
           let hook=candidate.memoizedState;
           for(let index=0;hook&&index<100;index++,hook=hook.next){
             const state=hook.memoizedState;
             if(state&&typeof state.pending==='boolean'&&Array.isArray(state.request?.purchases))guardStates.push(state.pending);
           }
         }
       }
       return {guardStates,reviewStatus:[...element.querySelectorAll('.flyer-candidate [role="status"]')].map(node=>node.textContent),
         referenceLabels:[...element.querySelectorAll('.flyer-candidate fieldset label')].map(node=>({text:node.textContent,checked:node.querySelector('input')?.checked})),
         forms:document.querySelectorAll('.purchase-package-correction').length,
         appAsset:[...document.querySelectorAll('script[src]')].map(node=>new URL(node.src).pathname.split('/').at(-1))};
     });
     console.info('Synthetic flyer correction in-flight diagnostic:',JSON.stringify({...ui,heldPayloadMatches,reviewPanels:await panel.count(),detailPanels:await detail.count()}));
     throw error;
   }
   await expect(row.getByRole('status')).toContainText('Kein bestätigter Haushalts-Preisverlauf');
   expect(await rows()).toEqual(before);
 } finally {release();}
 await page.unroute(endpoint,hold);
 await expect(form).toHaveCount(0,{timeout:15000});
 const after=before.map(record=>record.kind==='purchase'&&record.data.id===purchaseId?{...record,data:{...record.data,lines:record.data.lines.map(line=>line.id==='line-1'?{...line,packSize:500}:line)}}:record);
 await expect.poll(rows).toEqual(after);

 // The still-open flyer review must not keep stale channel confirmation.
 // Wait for the changed confirmed label, not only disappearance of the correction form.
 await expect(purchase).toHaveAccessibleName(/Fixture receipt market.*3,96.*\/ 2 l/u,{timeout:30000});
 await expect(purchase).not.toBeChecked();
 await expect(row.getByRole('status')).toContainText('Kein bestätigter Vergleichspreis im gleichen Verkaufskanal');
 await purchase.check();
 await expect(row.getByRole('status')).toContainText(/24,7% günstiger als 1,98/u);
 expect(await rows()).toEqual(after);
 await button(panel,'Prospektprüfung schließen').click();expect(await rows()).toEqual(after);
});
