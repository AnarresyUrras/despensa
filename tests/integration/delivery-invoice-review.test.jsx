import { cleanup,render,screen,fireEvent,waitFor } from '@testing-library/react';
import { afterEach,expect,test,vi } from 'vitest';
import { ReceiptInvoicePreparation } from '../../src/features/receipts/ReceiptInvoicePreparation.jsx';
import { readDeliveryInvoicePdf } from '../../src/services/receipts/deliveryInvoicePdf.js';
import { NormalizedPurchaseForm } from '../../src/features/spending/NormalizedPurchaseForm.jsx';
vi.mock('../../src/services/receipts/deliveryInvoicePdf.js',()=>({readDeliveryInvoicePdf:vi.fn()}));
const location={id:'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',type:'custom',customName:'Fixture shelf'};
const product={id:'product-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',name:'Fixture beans',defaultLocationId:location.id,packSize:500,packUnit:'g'};
const data={storageVersion:2,householdId:'fictional-household',retailers:[],locations:[location],products:[product],purchases:[]};
const draft={id:'a3333333-1111-5111-8111-333333333333',date:'2026-12-20',store:'REWE Lieferservice',expectedTotal:'2.50',coupon:'0',
  invoice:{source:'rewe-delivery',bonusCents:100,cardCents:150},discounts:[],lines:[
    {id:'one',description:'Fixture beans',amount:'3.00',destination:'',productId:'',locationId:'',packageCount:'2',receiptQuantity:'2',packSize:'500',packUnit:'g',packMetadataSource:'receipt',ean:'',onOffer:'',stockUnit:'packages'},
    {id:'two',description:'Fixture deposit return',amount:'-0.50',destination:'expense',invoiceAdjustment:'deposit-return',ean:'',stockUnit:'packages',onOffer:''}
  ]};
afterEach(()=>{cleanup();vi.clearAllMocks();});
test('invoice review shows payment, keeps signed adjustment locked, prefills product and submits exact data',async()=>{
  const submit=vi.fn().mockResolvedValue(true);render(<NormalizedPurchaseForm compactReceipt initialDraft={draft} data={data} onSubmit={submit}/>);
  expect(screen.getByText(/REWE Bonus.*1,00.*Kreditkarte.*1,50/u)).toBeTruthy();
  expect(screen.getAllByLabelText('Zuordnung').map(x=>x.value)).toEqual(['existing']);
  expect(screen.getByText('Rechnungsausgleich – kein Vorrat')).toBeTruthy();
  expect(screen.queryByText(/separaten Einkauf/iu)).toBeNull();
  fireEvent.click(screen.getByText('Neues Geschäft oder abweichenden Namen bestätigen'));
  fireEvent.click(screen.getByRole('button',{name:'Einkauf speichern'}));
  await waitFor(()=>expect(submit).toHaveBeenCalledTimes(1));
  expect(submit.mock.calls[0][0]).toMatchObject({totalCents:250,invoice:draft.invoice,lines:[{productId:product.id,packageCount:2,packSize:500,amountCents:300},{productId:null,amountCents:-50,invoiceAdjustment:'deposit-return'}]});
});
test('shows duplicate state only and does not render a second writable purchase',()=>{
  const submit=vi.fn();render(<ReceiptInvoicePreparation draft={draft} purchaseData={data} purchases={[{id:draft.id}]} canConfirm onNormalizedPurchase={submit} onClose={vi.fn()}/>);
  expect(screen.getByText('Diese Rechnung ist bereits gespeichert. Sie wird nicht erneut importiert.')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Einkauf speichern'})).toBeNull();expect(submit).not.toHaveBeenCalled();
});
test('rejects encrypted PDF visibly and never saves',async()=>{
  vi.mocked(readDeliveryInvoicePdf).mockRejectedValueOnce({code:'PDF_PASSWORD_REQUIRED'});
  const parsed=vi.fn();const submit=vi.fn();render(<ReceiptInvoicePreparation file={new File(['fixture'],'private.pdf')} purchaseData={data} canConfirm onParsed={parsed} onNormalizedPurchase={submit} onClose={vi.fn()} onRetake={vi.fn()}/>);
  expect(await screen.findByText('Die PDF ist passwortgeschützt.')).toBeTruthy();expect(parsed).not.toHaveBeenCalled();expect(submit).not.toHaveBeenCalled();
});
test.each([0,1])('closes invoice from either end without saving (%i)',index=>{
  const close=vi.fn();const submit=vi.fn();
  render(<ReceiptInvoicePreparation draft={draft} purchaseData={data} canConfirm onNormalizedPurchase={submit} onClose={close}/>);
  const buttons=screen.getAllByRole('button',{name:'Rechnung schließen',exact:true});
  expect(buttons).toHaveLength(2);
  const summary=screen.getByText(/1 Produkte erkannt/u);
  expect(buttons[0].compareDocumentPosition(summary)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(summary.compareDocumentPosition(buttons[1])&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(buttons[index]);
  expect(close).toHaveBeenCalledTimes(1);expect(submit).not.toHaveBeenCalled();
});
test.each([{pending:true},{busy:true}])('both close buttons and Escape respect a locked review (%j)',props=>{
  const close=vi.fn();
  render(<ReceiptInvoicePreparation draft={draft} purchaseData={data} canConfirm onNormalizedPurchase={vi.fn()} onClose={close} {...props}/>);
  const buttons=screen.getAllByRole('button',{name:'Rechnung schließen',exact:true});
  expect(buttons).toHaveLength(2);
  for(const button of buttons){expect(button.disabled).toBe(true);fireEvent.click(button);}
  fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});
  expect(close).not.toHaveBeenCalled();
});
