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

it('suggests linking an existing exact name explicitly, without creating or changing any product', () => {
  const draft=createNormalizedReceiptDraft({retailer:'NORMA',date:'2026-03-16',totalCents:349,items:[
    {kind:'product',description:'Reis',amountCents:349}
  ]});
  const product={id:'product-00000000-0000-4000-8000-000000000001',name:'Reis',packSize:500,packUnit:'g',defaultLocationId:null};
  const changes=vi.fn();
  const submit=vi.fn();
  render(<NormalizedPurchaseForm compactReceipt initialDraft={draft} data={{retailers:[],locations:[],products:[product]}} onDraftChange={changes} onSubmit={submit}/>);
  fireEvent.click(screen.getByRole('button',{name:'Neues Produkt',exact:true}));
  fireEvent.click(screen.getByRole('button',{name:'Vorhandenes Produkt verwenden: Reis'}));
  expect(changes.mock.calls.at(-1)[0].lines[0]).toMatchObject({destination:'existing',productId:product.id,packSize:500,packUnit:'g'});
  expect(submit).not.toHaveBeenCalled();
});
