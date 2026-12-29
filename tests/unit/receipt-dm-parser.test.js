import {describe,expect,it} from 'vitest';
import {parseReceipt} from '../../src/domain/receipts/receiptParser.js';
import {preferPaddleCandidate} from '../../src/services/receipts/paddleReceiptSelection.js';
const synthetic = [
  'dm-drogerie markt', 'TESTFILIALE', '01.02.2026 10:11',
  'WATTE TEST 2,35 1','SCHWAMM TEST 1,20 1','2x 1.05 TESTBEUTEL 2,10 1',
  'BÜRSTE TEST 1,50 1','SEIFE TEST 2,75 1','TUCH TEST 1,40 1','CREME TEST 3,30 1',
  'SUMME EUR 14,60','MasterCard EUR -14,60','MwSt-Satz Brutto Netto MwSt',
  '1=19,00% 14,60 12,27 2,33','Deine PAYBACK Kartennr. XXXXX','Punktestand vor Einkauf: 200',
  'Dieser Punktestand entspricht: 2,00 EUR','Dies entspricht 0,07 EUR'
].join('\n');
describe('DM receipt with numeric tax markers',()=>{
  it('parses seven items and reconciles the printed total, not loyalty balances',()=>{
    const result=parseReceipt(synthetic);
    expect(result).toMatchObject({retailer:'DM',date:'2026-02-01',totalCents:1460,subtotalCents:1460,reconciled:true});
    expect(result.items).toHaveLength(7);
    expect(result.items[2]).toMatchObject({description:'TESTBEUTEL',quantity:2,unitPriceCents:105,amountCents:210});
    expect(result.items.some(x=>/PAYBACK|Punktestand|entspricht/i.test(x.description))).toBe(false);
  });
  it('does not trust contradictory multipack arithmetic',()=>{
    const result=parseReceipt(synthetic.replace('2x 1.05','2x 1.06'));
    expect(result.items[2].quantityConflict).toBeDefined();
    expect(result.reconciled).toBe(false);
  });
  it('never reads a loyalty balance as a product, even with no detected store or total',()=>{
    const result=parseReceipt('UNBEKANNT\nTESTWARE 1,00\nDeine PAYBACK Kartennr. XXXXX\nDieser Punktestand entspricht: 2,00 EUR');
    expect(result.items).toHaveLength(1);
    expect(result.totalCents).toBeNull();
  });
  it('prefers an independently reconciled detail reading over an incomplete original',()=>{
    const partial='dm-drogerie markt\nCREME TEST 3,30 1\nSUMME EUR 14,60';
    expect(preferPaddleCandidate({text:partial},{text:synthetic})).toBe(true);
  });
});
