import { test,expect,signIn,nav,fixtureReceiptDraftScope } from './fixture.mjs';
import { deliveryInvoicePdf } from '../fixtures/delivery-invoice.mjs';
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const label=(scope,name)=>scope.getByLabel(name,{exact:true});
const select=(scope,name)=>scope.getByRole('combobox',{name,exact:true});
async function records(households,kind){const {data,error}=await households.a.client.from('household_items').select('data').eq('household_id',households.shared.id).eq('kind',kind);if(error)throw error;return data.map(row=>row.data);}

test('imports a signed, multipage PDF invoice privately, resumes review and prevents duplicate stock',async({page,ownerHousehold:households})=>{
  await signIn(page,households.a);await nav(page,'Ausgaben');
  const location=(await records(households,'location')).find(row=>row.type==='cabinet');expect(location).toBeTruthy();
  const before=await records(households,'purchase');const stockBefore=await records(households,'stock');
  const capture=page.getByRole('dialog',{name:'Kassenbon scannen',exact:true});
  const review=page.getByRole('dialog',{name:'Lieferrechnung prüfen',exact:true});
  const open=async()=>{await button(page,'Kassenbon scannen').click();await label(capture,'PDF-Rechnung importieren').setInputFiles(deliveryInvoicePdf());};
  await open();await expect(review.getByText(/2 Produkte erkannt/u)).toBeVisible({timeout:30000});
  await expect(review.getByText('Positionen bereit: 2 · zu klären: 2')).toBeVisible();
  await expect(button(review,'Einkauf prüfen')).toHaveCount(0);
  await expect(review.getByText(/REWE Bonus.*1,00.*Kreditkarte.*3,00/u)).toBeVisible();
  expect(await records(households,'purchase')).toEqual(before);expect(await records(households,'stock')).toEqual(stockBefore);
  const closeButtons=button(review,'Rechnung schließen');
  await expect(closeButtons).toHaveCount(2);
  await expect(closeButtons.first()).toBeInViewport();
  await closeButtons.first().click();await expect(review).toHaveCount(0);
  expect(await records(households,'purchase')).toEqual(before);
  await open();await expect(review.getByText(/2 Produkte erkannt/u)).toBeVisible({timeout:30000});
  await label(review,'Neues Geschäft oder abweichenden Namen bestätigen').check();
  const lines=review.locator('.receipt-review-line');await expect(lines).toHaveCount(4);
  for(const [i,count,size] of [[0,'3','500'],[1,'1','250']]){
    const line=lines.nth(i);await button(line,'Neues Produkt').click();
    await expect(select(line,'Zuordnung')).toHaveValue('new');
    await expect(line.locator('details.receipt-line-fields')).toHaveJSProperty('open',true);
    await select(line,'Lagerort').selectOption(location.id);
    await expect(label(line,'Anzahl')).toHaveValue(count);await expect(label(line,'Inhalt je Verpackung')).toHaveValue(size);await expect(select(line,'Einheit')).toHaveValue('g');
  }
  await expect(lines.nth(2)).toContainText(/-0,50\s*€/u);
  await expect(select(lines.nth(2),'Zuordnung')).toHaveCount(0);
  const expectedDraftScope=await fixtureReceiptDraftScope(households);
  const stored=()=>page.evaluate(scope=>new Promise((resolve,reject)=>{
    const open=indexedDB.open('squiroo-receipt-drafts-v1',1);open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result;
      const tx=db.transaction('drafts','readonly');const read=tx.objectStore('drafts').get(scope);read.onsuccess=()=>resolve(read.result??null);tx.oncomplete=()=>db.close();};
  }),expectedDraftScope);
  await expect.poll(async()=> (await stored())?.draft?.invoiceForm?.lines?.[1]?.locationId).toBe(location.id);
  const savedDraft=await stored();expect(savedDraft.draft.photo).toBeUndefined();expect(JSON.stringify(savedDraft)).not.toMatch(/PRIVATE FIXTURE|FIXTURE-TEST-1|fictional-delivery-invoice/);
  const id=savedDraft.draft.invoiceDraft.id;
  await page.reload();await expect(review.getByText(/2 Produkte erkannt/u)).toBeVisible({timeout:30000});
  await button(review,'Einkauf speichern').click();await expect(review.getByText('Diese Rechnung ist bereits gespeichert. Sie wird nicht erneut importiert.',{exact:true})).toBeVisible({timeout:30000});
  await expect.poll(async()=> (await records(households,'purchase')).filter(row=>row.id===id).length).toBe(1);
  const receipt=(await records(households,'purchase')).find(row=>row.id===id);expect(receipt).toMatchObject({totalCents:400,invoice:{source:'rewe-delivery',bonusCents:100,cardCents:300}});
  expect(receipt.lines[0]).toMatchObject({packageCount:3,packSize:500,amountCents:300});expect(receipt.lines[1]).toMatchObject({packageCount:1,packSize:250,amountCents:100});
  expect(receipt.lines[2]).toMatchObject({productId:null,amountCents:-50,invoiceAdjustment:'deposit-return'});
  const stockAfter=await records(households,'stock');expect(stockAfter.find(row=>row.productId===receipt.lines[0].productId)).toMatchObject({closed:3});expect(stockAfter.find(row=>row.productId===receipt.lines[1].productId)).toMatchObject({closed:1});
  expect(JSON.stringify(receipt)).not.toMatch(/PRIVATE FIXTURE|FIXTURE-TEST-1/);
  await expect(closeButtons).toHaveCount(2);
  await closeButtons.last().click();
  await expect(review).toHaveCount(0);
  await nav(page,'Angebote');
  for(const name of [/Fixture dry beans/iu,/Fixture apples/iu]){
    const product=page.locator('.ux07-product-list').getByRole('button',{name});
    await expect(product).toBeVisible({timeout:20000});await product.click();
    const detail=page.getByRole('region',{name:new RegExp('Details: '+name.source,'iu')});
    await expect(detail.getByText('Geschätzt üblich',{exact:true})).toBeVisible();
    await expect(detail.locator('.ux07-price-summary strong')).toHaveText([/1,00\s*€/u,'–',/1,00\s*€/u]);
  }
  // Reload restores the private invoice over the default app view. Navigate
  // to expenses again after dismissing it before repeating the import.
  await nav(page,'Ausgaben');
  await open();await expect(review.getByText('Diese Rechnung ist bereits gespeichert. Sie wird nicht erneut importiert.',{exact:true})).toBeVisible({timeout:30000});
  await expect(button(review,'Einkauf speichern')).toHaveCount(0);expect(await records(households,'stock')).toEqual(stockAfter);
});
