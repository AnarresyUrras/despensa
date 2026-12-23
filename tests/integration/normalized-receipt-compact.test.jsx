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
