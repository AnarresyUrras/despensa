import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { ReceiptPreparation } from '../../src/features/receipts/ReceiptPreparation.jsx';
import { i18n, createLocaleFormatters } from '../../src/i18n/index.js';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NormalizedPurchaseForm } from '../../src/features/spending/NormalizedPurchaseForm.jsx';
import { createNormalizedReceiptDraft } from '../../src/domain/receipts/normalizedReceiptDraft.js';

afterEach(cleanup);
it('shows compact lines, explicit assignment and opens missing inventory details without saving', () => {
  const draft=createNormalizedReceiptDraft({retailer:'NORMA',date:null,totalCents:428,items:[
    {kind:'product',description:'Lager',quantity:4,unitPriceCents:99,amountCents:396},
    {kind:'deposit',description:'Pfand',amountCents:32}
  ]});
  const submit=vi.fn();
  const {container}=render(<NormalizedPurchaseForm compactReceipt initialDraft={draft} data={{retailers:[],locations:[],products:[]}} onSubmit={submit}/>);
  const details=[...container.querySelectorAll('.receipt-line-fields')];
  expect(details.every(item=>!item.open)).toBe(true);
  expect(screen.getByText('Lager')).toBeTruthy();
  expect(screen.getAllByLabelText('Zuordnung').map(select=>select.value)).toEqual(['','expense']);
  expect(screen.getByLabelText('Datum').value).toBe('');
  fireEvent.change(screen.getAllByLabelText('Zuordnung')[0],{target:{value:'new'}});
  expect(details[0].open).toBe(true);
  expect(screen.getByLabelText('Anzahl').value).toBe('4');
  details[0].open=false;
  fireEvent.invalid(screen.getByLabelText('Inhalt je Verpackung'));
  expect(details[0].open).toBe(true);
  expect(details[1].open).toBe(false);
  expect(submit).not.toHaveBeenCalled();
});

it('interpolates Spanish receipt amounts and allows explicit format selection before drafting', () => {
  const snapshot = vi.fn();
  const submit = vi.fn();
  const photo = new File(['fictional'],'receipt.jpg',{type:'image/jpeg'});
  render(<ReceiptPreparation photo={photo} initialSnapshot={{result:{text:'Unreadable\nRice 1.99 € A\nSumme 1.99 €',confidence:60}}}
    onSnapshot={snapshot} onClose={vi.fn()} onRetake={vi.fn()} purchaseData={{storageVersion:2,retailers:[],locations:[],products:[]}}
    onNormalizedPurchase={submit} t={i18n.forLocale('es').t} formats={createLocaleFormatters('es')}/>);
  fireEvent.change(screen.getByLabelText('Formato del ticket'),{target:{value:'NORMA'}});
  expect(screen.getByText(/Líneas: 1 · Total: 1,99/u)).toBeTruthy();
  expect(screen.queryByText(/\{amount\}/u)).toBeNull();
  expect(snapshot.mock.calls.at(-1)[0].retailerOverride).toBe('NORMA');
  fireEvent.click(screen.getByRole('button',{name:'Revisar compra'}));
  expect(screen.getByLabelText('Tienda').value).toBe('NORMA');
  expect(screen.getByLabelText('Fecha').value).toBe('');
  expect(submit).not.toHaveBeenCalled();
});

it('opens new product inline, suggests only explicitly printed package size and keeps OCR evidence and optional settings intact', async () => {
  const draft=createNormalizedReceiptDraft({retailer:'NORMA',date:'2026-03-16',totalCents:349,items:[
    {kind:'product',description:'Reis 0,5 kg',amountCents:349}
  ]});
  const location={id:'loc-b5c7a598-6fe5-88ec-8f08-b3f004c578be',type:'cabinet',number:1,customName:null};
  const submit=vi.fn();
  const changes=vi.fn();
  render(<NormalizedPurchaseForm compactReceipt initialDraft={draft} data={{retailers:[],locations:[location],products:[]}} onDraftChange={changes} onSubmit={submit}/>);
  fireEvent.click(screen.getByRole('button',{name:'Neues Produkt',exact:true}));
  expect(screen.getByLabelText('Zuordnung').value).toBe('new');
  expect(screen.getByLabelText('Beschreibung').value).toBe('Reis 0,5 kg');
  expect(screen.getByLabelText('Betrag (€)').value).toBe('3.49');
  expect(screen.getByLabelText('Lagerort').value).toBe(location.id);
  expect(screen.getByLabelText('Inhalt je Verpackung').value).toBe('500');
  expect(screen.getByLabelText('Einheit').value).toBe('g');
  expect(screen.getByLabelText('Anzahl').value).toBe('');
  expect(screen.queryByLabelText('EAN')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'1 Verpackung'}));
  expect(screen.getByLabelText('Anzahl').value).toBe('1');
  fireEvent.click(screen.getByRole('button',{name:'Optionale Produktdaten'}));
  expect(screen.getByLabelText('EAN')).toBeTruthy();
  expect(changes.mock.calls.at(-1)[0].lines[0]).toMatchObject({destination:'new',packageCount:'1',packSize:'500',packUnit:'g'});
  expect(submit).not.toHaveBeenCalled();
});

it('prefills an existing exact name and keeps an explicit alternative without creating or changing any product', () => {
  const draft=createNormalizedReceiptDraft({retailer:'NORMA',date:'2026-03-16',totalCents:349,items:[
    {kind:'product',description:'Reis',amountCents:349}
  ]});
  const product={id:'product-00000000-0000-4000-8000-000000000001',name:'Reis',packSize:500,packUnit:'g',defaultLocationId:null};
  const changes=vi.fn();
  const submit=vi.fn();
  render(<NormalizedPurchaseForm compactReceipt initialDraft={draft} data={{retailers:[],locations:[],products:[product]}} onDraftChange={changes} onSubmit={submit}/>);
  expect(screen.getByLabelText('Zuordnung').value).toBe('existing');
  expect(screen.getByText('Erkannt: Reis')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'1 Verpackung'}));
  fireEvent.change(screen.getByLabelText('Zuordnung'), {target:{value:'new'}});
  fireEvent.click(screen.getByRole('button',{name:'Vorhandenes Produkt verwenden: Reis'}));
  expect(changes.mock.calls.at(-1)[0].lines[0]).toMatchObject({destination:'existing',productId:product.id,packSize:500,packUnit:'g'});
  expect(submit).not.toHaveBeenCalled();
});

it('retains the recorded weight on existing-product assignment and saves canonical units with the actual paid price', async () => {
  const draft=createNormalizedReceiptDraft({retailer:'Fixture Market',date:'2026-03-16',totalCents:150,items:[
    {kind:'product',description:'Fixture vegetables',quantity:0.375,unit:'kg',unitPriceCents:400,amountCents:150}
  ]});
  const location={id:'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',type:'custom',customName:'Shelf'};
  const product={id:'product-00000000-0000-4000-8000-000000000001',name:'Fixture vegetables',packSize:1000,packUnit:'g',defaultLocationId:location.id};
  const retailer={id:'retailer-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',name:'Fixture Market',aliases:[]};
  const submit=vi.fn();
  render(<NormalizedPurchaseForm compactReceipt initialDraft={draft} data={{retailers:[retailer],locations:[location],products:[product]}} onSubmit={submit}/>);
  fireEvent.change(screen.getByLabelText('Zuordnung'),{target:{value:'existing'}});
  fireEvent.change(screen.getByLabelText('Produkt'),{target:{value:product.id}});
  expect(screen.getByLabelText('Anzahl').value).toBe('1');
  expect(screen.getByLabelText('Inhalt je Verpackung').value).toBe('375');
  expect(screen.getByLabelText('Einheit').value).toBe('g');
  expect(screen.getByText(/Vergleichspreis: 4,00\s*€\/kg/u)).toBeTruthy();
  fireEvent.submit(screen.getByRole('button',{name:'Einkauf speichern'}).closest('form'));
  await vi.waitFor(()=>expect(submit).toHaveBeenCalledWith(expect.objectContaining({totalCents:150,lines:[expect.objectContaining({productId:product.id,packageCount:1,packSize:375,packUnit:'g',amountCents:150})]})));
});

it('preserves explicit decimal litre edits through a resumed draft and converts exactly once at submit', async () => {
  const draft=createNormalizedReceiptDraft({retailer:'Fixture Market',date:'2026-03-16',totalCents:360,items:[{kind:'product',description:'Fixture juice',amountCents:360}]});
  const location={id:'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',type:'custom',customName:'Shelf'};
  const retailer={id:'retailer-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',name:'Fixture Market',aliases:[]};
  const submit=vi.fn(), changes=vi.fn();
  const props={compactReceipt:true,initialDraft:draft,data:{retailers:[retailer],locations:[location],products:[]},onSubmit:submit,onDraftChange:changes};
  const view=render(<NormalizedPurchaseForm {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'Neues Produkt',exact:true}));
  fireEvent.change(screen.getByLabelText('Anzahl'),{target:{value:'2'}});
  fireEvent.change(screen.getByLabelText('Inhalt je Verpackung'),{target:{value:'0.75'}});
  fireEvent.change(screen.getByLabelText('Einheit'),{target:{value:'l'}});
  expect(screen.getByText(/Vergleichspreis: 2,40\s*€\/l/u)).toBeTruthy();
  const resume=changes.mock.calls.at(-1)[0];
  expect(resume.lines[0]).toMatchObject({packSize:'0.75',packUnit:'l',packageCount:'2'});
  view.unmount();
  render(<NormalizedPurchaseForm {...props} resumeDraft={resume}/>);
  expect(screen.getByLabelText('Inhalt je Verpackung').value).toBe('0.75');
  expect(screen.getByLabelText('Einheit').value).toBe('l');
  fireEvent.submit(screen.getByRole('button',{name:'Einkauf speichern'}).closest('form'));
  await vi.waitFor(()=>expect(submit).toHaveBeenCalledWith(expect.objectContaining({totalCents:360,lines:[expect.objectContaining({packageCount:2,packSize:750,packUnit:'ml',amountCents:360})]})));
});

it('groups receipt storage choices by wall, orders each group naturally, and preserves location IDs', () => {
  const draft = createNormalizedReceiptDraft({ retailer: 'Fixture Market', date: '2026-03-16', totalCents: 320,
    items: [{ kind: 'product', description: 'Fixture rice', amountCents: 320 }] });
  const fixtures = [
    ['z', 'Shelf 10'], ['y', 'Freezer'], ['x', 'Shelf 2'], ['w', 'Basket'], ['v', 'Cooler'], ['u', 'Drawer']
  ].map(([_key, customName], index) => ({ id: 'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa' + index, type: 'custom', customName }));
  const [z, y, x, w, v, u] = fixtures;
  const kitchenLayouts = [{ walls: [
    { name: 'West wall', furniture: [{ locationId: z.id }, { locationId: x.id }, { locationId: w.id }] },
    { name: 'East wall', furniture: [{ locationId: u.id }, { locationId: u.id }] }
  ] }];
  const changes = vi.fn();
  const data = { retailers: [], products: [], locations: fixtures, kitchenLayouts };
  render(<NormalizedPurchaseForm compactReceipt initialDraft={draft} data={data} onDraftChange={changes} onSubmit={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Neues Produkt', exact: true }));
  const select = screen.getByLabelText('Lagerort');
  expect([...select.querySelectorAll('optgroup')].map(group => [group.label, [...group.querySelectorAll('option')].map(option => option.value)])).toEqual([
    ['East wall', [u.id]], ['West wall', [w.id, x.id, z.id]], ['Sonstige', [v.id, y.id]]
  ]);
  expect([...select.options].map(option => option.textContent)).toEqual([
    'Auswählen', 'East wall – Drawer', 'West wall – Basket', 'West wall – Shelf 2', 'West wall – Shelf 10', 'Cooler', 'Freezer'
  ]);
  fireEvent.change(select, { target: { value: x.id } });
  expect(changes.mock.calls.at(-1)[0].lines[0].locationId).toBe(x.id);
  expect(data.locations).toEqual(fixtures);
});

it('assigns a new product without losing an explicitly measured dot-decimal OCR rate', async () => {
  const draft = createNormalizedReceiptDraft(parseReceipt('TESTWARE 1,80\n0,750 l x 2.40 EUR/l\nSUMME 1,80'));
  const location={id:'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',type:'custom',customName:'Shelf'};
  const changes = vi.fn();
  render(<NormalizedPurchaseForm compactReceipt initialDraft={draft} data={{retailers:[],locations:[location],products:[]}} onDraftChange={changes} onSubmit={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:'Neues Produkt',exact:true}));
  expect(screen.getByLabelText('Anzahl').value).toBe('1');
  expect(screen.getByLabelText('Inhalt je Verpackung').value).toBe('750');
  expect(screen.getByLabelText('Einheit').value).toBe('ml');
  expect(changes.mock.calls.at(-1)[0].lines[0]).toMatchObject({destination:'new',packageCount:'1',packSize:'750',packUnit:'ml'});
});
