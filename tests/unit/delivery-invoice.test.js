import { describe,expect,test } from 'vitest';
import { invoicePageRows,parseDeliveryInvoice,createDeliveryInvoiceDraft,invoiceDraftId } from '../../src/domain/receipts/deliveryInvoice.js';
const span=(text,x,y)=>({str:text,transform:[1,0,0,1,x,y]});
const row=(text,y)=>text.map((value,i)=>span(value,[60,290,345,422,485][i],y));
const header=y=>row(['Bezeichnung','Menge','MwSt.','Einzelpreis','Summe Pos.'],y);
const fixture=()=>[
  [span('REWE Markt GmbH',60,750),span('Rechnung FIXTURE-ALPHA001',330,750),span('Lieferdatum:',330,730),span('04.01.2027',441,730),span('PRIVATE FIXTURE ADDRESS',60,720),
    ...header(600),...row(['Fixture Haferflocken 750g','2','B','2,30 €','4,60 €'],580),...row(['Fixture Äpfel ca. 500g','625g','B','3,20 €/kg','2,00 €'],564),...row(['Fixture Bohnen','1','B','1,50 €','1,50 €'],548),span('400g',60,541),span('1 von 2',530,100)],
  [...header(750),...row(['Fixture Saft 1l','1','B','1,25 €','1,25 €'],730),...row(['Pfandtasche','2','A','0,50 €','1,00 € *'],714),...row(['EW RUECKGABE V-MWST','-5','A','0,25 €','-1,25 € *'],698),...row(['Liefergebühr','1','A/B','0,90 €','0,90 €'],682),
    span('Summe',60,650),span('10,00 €',485,650),span('Steuersatz',60,620),span('A = 19 %',60,604),span('1,50 €',485,604),span('Gesamtbetrag',60,570),span('10,00 €',485,570),span('Eingelöstes Bonus-Guthaben',60,530),span('3,00 €',485,530),span('Kreditkarte',60,510),span('7,00 €',485,510),span('Gesammeltes Bonus-Guthaben:',148,410),span('0,50 €',485,410),span('PRIVATE FIXTURE PAYMENT DATA',60,100)]
];
const parse=spans=>parseDeliveryInvoice(spans.map(invoicePageRows));
describe('digital REWE delivery invoice',()=>{
  test('reconciles multiple pages, precise quantity, signed return, payment and wrapped line, ignoring footer/earned bonus',async()=>{
    const invoice=parse(fixture());expect(invoice.totalCents).toBe(1000);expect(invoice.payment).toEqual({bonusCents:300,cardCents:700});expect(invoice.items).toHaveLength(7);
    expect(invoice.items[0]).toMatchObject({packageCount:2,packSize:750,packUnit:'g',amountCents:460});
    expect(invoice.items[1]).toMatchObject({packageCount:1,packSize:625,packUnit:'g',amountCents:200});
    expect(invoice.items[2]).toMatchObject({description:'Fixture Bohnen 400g',packSize:400,packUnit:'g'});
    expect(invoice.items[5]).toMatchObject({kind:'adjustment',invoiceAdjustment:'deposit-return',amountCents:-125});
    const draft=await createDeliveryInvoiceDraft(invoice,'fixture-household');expect(draft.invoice).toEqual({source:'rewe-delivery',bonusCents:300,cardCents:700});
    expect(draft.lines[5]).toMatchObject({destination:'expense',amount:'-1.25'});expect(JSON.stringify(draft)).not.toMatch(/PRIVATE FIXTURE|FIXTURE-ALPHA001/);
    expect(draft.id).toBe(await invoiceDraftId('fixture-household','FIXTURE-ALPHA001'));expect(draft.id).not.toBe(await invoiceDraftId('other-household','FIXTURE-ALPHA001'));
  });
  test.each([['2,00 €','2,01 €','INVOICE_ROW'],['7,00 €','6,99 €','INVOICE_PAYMENT'],['10,00 €','11,00 €','INVOICE_TOTAL'],['EW RUECKGABE V-MWST','Unknown negative row','INVOICE_ADJUSTMENT']])('rejects invalid %s',(from,to,code)=>{
    const pages=fixture();let changed=false;for(const pg of pages)for(const item of pg)if(!changed&&item.str===from){item.str=to;changed=true;}
    expect(()=>parse(pages)).toThrow(code);
  });
  test('fails closed without REWE header or payment evidence',()=>{
    const pages=fixture();pages[0][0].str='Another retailer';expect(()=>parse(pages)).toThrow('INVOICE_FORMAT');
    const noPayment=fixture();noPayment[1]=noPayment[1].filter(item=>item.str!=='Kreditkarte');expect(()=>parse(noPayment)).toThrow('INVOICE_PAYMENT');
  });
});

test('reads an actual synthetic PDF through PDF.js without storing any raw text or file', async()=>{
  const { getDocument }=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const {readDeliveryInvoicePdf}=await import('../../src/services/receipts/deliveryInvoicePdf.js');
  const {deliveryInvoicePdf}=await import('../../e2e/fixtures/delivery-invoice.mjs');
  const pdf=deliveryInvoicePdf();const file={size:pdf.buffer.length,arrayBuffer:async()=>Uint8Array.from(pdf.buffer).buffer};
  const draft=await readDeliveryInvoicePdf(file,'fixture-household',{loadEngine:async()=>({getDocument})});
  expect(draft.expectedTotal).toBe('4.00');expect(draft.invoice).toMatchObject({bonusCents:100,cardCents:300});
  expect(draft.lines[1]).toMatchObject({packSize:'250',packUnit:'g',amount:'1.00'});expect(draft.lines[2].amount).toBe('-0.50');
  expect(JSON.stringify(draft)).not.toMatch(/PRIVATE FIXTURE|FIXTURE-TEST-1|fictional-delivery-invoice/);
});

test('item-specific discounts require review, do not become stock or tender',async()=>{
  const pages=fixture();pages[1].push(...row(['Aktionsrabatt: Fixture Saft','-1','B','0,20 €','-0,20 €'],667));
  for(const item of pages[1])if(item.str==='10,00 €')item.str='9,80 €';else if(item.str==='7,00 €')item.str='6,80 €';
  const draft=await createDeliveryInvoiceDraft(parse(pages),'fixture-household');
  expect(draft.discounts).toEqual([{id:expect.any(String),description:'Aktionsrabatt: Fixture Saft',amount:'0.20'}]);
  expect(draft.lines).toHaveLength(7);expect(draft.invoice).toMatchObject({bonusCents:300,cardCents:680});
});
