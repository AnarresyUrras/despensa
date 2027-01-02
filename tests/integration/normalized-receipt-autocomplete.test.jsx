import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createNormalizedReceiptDraft } from '../../src/domain/receipts/normalizedReceiptDraft.js';
import { NormalizedPurchaseForm } from '../../src/features/spending/NormalizedPurchaseForm.jsx';
import { lookupEan } from '../../src/services/openFoodFacts.js';
vi.mock('../../src/services/openFoodFacts.js', () => ({ lookupEan: vi.fn() }));
vi.mock('../../src/features/inventory/BarcodeScanner.jsx', () => ({ BarcodeScanner: ({ onDetect, onClose }) => <div><button onClick={()=>onDetect('1234567890123')}>Fixture scan</button><button onClick={onClose}>Cancel scan</button></div> }));
afterEach(()=>{cleanup();vi.clearAllMocks();});
const location={id:'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',type:'custom',customName:'Shelf'};
const retailer={id:'retailer-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',name:'Fixture Market',aliases:[]};
const product={id:'product-00000000-0000-4000-8000-000000000001',name:'Fixture rice',ean:'9876543210123',defaultLocationId:location.id,packSize:500,packUnit:'g'};
const data={retailers:[retailer],locations:[location],products:[product],purchases:[{retailerId:retailer.id,lines:[{description:'RICE 500',productId:product.id,packSize:500,packUnit:'g'}]}]};
function props(description='RICE 500',newData=data){return {compactReceipt:true,initialDraft:createNormalizedReceiptDraft({retailer:retailer.name,date:'2026-03-16',totalCents:200,items:[{kind:'product',description,amountCents:200}]}),data:newData,onDraftChange:vi.fn(),onSubmit:vi.fn()};}
it('uses a saved association and one-package confirmation, submits only on final save, and never overwrites a resumed manual edit',async()=>{
 const p=props(); const view=render(<NormalizedPurchaseForm {...p}/>);
 expect(screen.getByLabelText('Zuordnung').value).toBe('existing');
 expect(screen.getByLabelText('Lagerort').value).toBe(location.id);
 expect(screen.getByLabelText('Inhalt je Verpackung').value).toBe('500');
 fireEvent.click(screen.getByRole('button',{name:'1 Verpackung'}));
 expect(p.onSubmit).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('Inhalt je Verpackung'),{target:{value:'450'}});
 const resumed=p.onDraftChange.mock.calls.at(-1)[0];view.unmount();
 render(<NormalizedPurchaseForm {...p} resumeDraft={resumed}/>);
 expect(screen.getByLabelText('Inhalt je Verpackung').value).toBe('450');
 fireEvent.submit(screen.getByRole('button',{name:'Einkauf speichern'}).closest('form'));
 await waitFor(()=>expect(p.onSubmit).toHaveBeenCalledWith(expect.objectContaining({newProducts:[],lines:[expect.objectContaining({productId:product.id,locationId:location.id,packageCount:1,packSize:450,packUnit:'g'})]})));
});
it('looks up a deliberately scanned new package without altering the receipt description or quantity',async()=>{
 lookupEan.mockResolvedValue({name:'Other label',size:750,unit:'ml'});
 const p=props('FICTIONAL JUICE',{...data,products:[],purchases:[]});render(<NormalizedPurchaseForm {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'Neues Produkt',exact:true}));
 fireEvent.click(screen.getByRole('button',{name:'Verpackungsbarcode scannen'}));fireEvent.click(screen.getByRole('button',{name:'Fixture scan'}));
 await waitFor(()=>expect(screen.getByLabelText('Inhalt je Verpackung').value).toBe('750'));
 expect(screen.getByLabelText('Einheit').value).toBe('ml');expect(screen.getByLabelText('Beschreibung').value).toBe('FICTIONAL JUICE');
 expect(screen.getByLabelText('Anzahl').value).toBe('');expect(lookupEan).toHaveBeenCalledWith('1234567890123');expect(p.onSubmit).not.toHaveBeenCalled();
});
it('does not replace a manual package edit made while lookup is pending',async()=>{
 let resolve;lookupEan.mockReturnValue(new Promise(r=>{resolve=r}));
 const p=props('FICTIONAL JUICE',{...data,products:[],purchases:[]});render(<NormalizedPurchaseForm {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'Neues Produkt',exact:true}));fireEvent.click(screen.getByRole('button',{name:'Verpackungsbarcode scannen'}));fireEvent.click(screen.getByRole('button',{name:'Fixture scan'}));
 fireEvent.change(screen.getByLabelText('Inhalt je Verpackung'),{target:{value:'600'}});fireEvent.change(screen.getByLabelText('Einheit'),{target:{value:'ml'}});
 resolve({size:750,unit:'ml'});await waitFor(()=>expect(screen.getByText('Verpackungsdaten von Open Food Facts. Bitte prüfen.')).toBeTruthy());
 expect(screen.getByLabelText('Inhalt je Verpackung').value).toBe('600');expect(p.onSubmit).not.toHaveBeenCalled();
});
it('uses a known scanned barcode locally instead of creating a duplicate product',async()=>{
 const p=props('OTHER RECEIPT NAME',{...data,products:[{...product,ean:'1234567890123'}]});render(<NormalizedPurchaseForm {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'Neues Produkt',exact:true}));fireEvent.click(screen.getByRole('button',{name:'Verpackungsbarcode scannen'}));fireEvent.click(screen.getByRole('button',{name:'Fixture scan'}));
 expect(screen.getByLabelText('Zuordnung').value).toBe('existing');expect(screen.getByLabelText('Produkt').value).toBe(product.id);expect(lookupEan).not.toHaveBeenCalled();
 expect(p.onSubmit).not.toHaveBeenCalled();
});
it('requires renewed confirmation after a retailer-specific match changes',async()=>{
 const p=props();render(<NormalizedPurchaseForm {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'1 Verpackung'}));
 fireEvent.change(screen.getByLabelText('Geschäft'),{target:{value:'Fixture other retailer'}});
 fireEvent.submit(screen.getByRole('button',{name:'Einkauf speichern'}).closest('form'));
 expect(screen.getByRole('alert').textContent).toContain('automatische Zuordnung');
 expect(p.onSubmit).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Zuordnung bestätigen'}));
 expect(screen.queryByRole('button',{name:'Zuordnung bestätigen'})).toBeNull();
});

it('orders the imported receipt product picker alphabetically before and after selection', () => {
 const products=Object.freeze([{...product,name:'Zucker'}, {...product,id:'product-00000000-0000-4000-8000-000000000002',name:'Äpfel 10'}, {...product,id:'product-00000000-0000-4000-8000-000000000003',name:'Apfel 2'}]);
 const p=props('RICE 500',{...data,products});
 render(<NormalizedPurchaseForm {...p}/>);
 const picker=screen.getByLabelText('Produkt');
 expect(Array.from(picker.options).slice(1).map(option=>option.text)).toEqual(['Apfel 2','Äpfel 10','Zucker']);
 expect(picker.value).toBe(product.id);
 fireEvent.change(picker,{target:{value:products[1].id}});
 expect(picker.value).toBe(products[1].id);
 expect(Array.from(picker.options).slice(1).map(option=>option.text)).toEqual(['Apfel 2','Äpfel 10','Zucker']);
 expect(products.map(row=>row.name)).toEqual(['Zucker','Äpfel 10','Apfel 2']);
 expect(p.onSubmit).not.toHaveBeenCalled();
});
