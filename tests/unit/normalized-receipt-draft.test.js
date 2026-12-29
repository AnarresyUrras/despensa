import { describe, expect, it } from 'vitest';
import { createNormalizedReceiptDraft } from '../../src/domain/receipts/normalizedReceiptDraft.js';

describe('normalized receipt draft', () => {
  const receipt = {
    retailer: 'REWE', date: '2026-12-19', totalCents: 450,
    items: [
      { kind: 'product', description: 'Rice', amountCents: 500, quantity: 2 },
      { kind: 'discount', description: 'Coupon', amountCents: -50 }
    ]
  };
  it('preserves receipt evidence without guessing inventory assignments', () => {
    let next = 0;
    const draft = createNormalizedReceiptDraft(receipt, () => String(++next));
    expect(draft).toMatchObject({
      id: '2', store: 'REWE', date: '2026-12-19',
      expectedTotal: '4.50', coupon: '0.50',
      lines: [{ id: '1', description: 'Rice', amount: '5.00',
        destination: '', productId: '', packageCount: '', packUnit: '' }]
    });
  });
  it('keeps missing OCR totals empty for explicit review', () => {
    expect(createNormalizedReceiptDraft({ ...receipt, totalCents: null }, () => 'id').expectedTotal).toBe('');
  });
  it('rejects returns instead of silently counting them as expenses', () => {
    expect(() => createNormalizedReceiptDraft({
      ...receipt, items: [{ kind: 'return', amountCents: -100 }]
    }, () => 'id')).toThrow();
  });
});

it('retains reviewed quantity evidence without assigning products or inventing a missing date', () => {
  const draft = createNormalizedReceiptDraft({ retailer:'NORMA',date:null,totalCents:428,items:[
    {kind:'product',description:'Lager',quantity:4,unitPriceCents:99,amountCents:396,unit:null},
    {kind:'deposit',description:'Pfand',quantity:4,unitPriceCents:8,amountCents:32,unit:null},
    {kind:'product',description:'Other',quantity:2,unitPriceCents:null,amountCents:0,quantityConflict:{quantity:2}}
  ] },()=>crypto.randomUUID());
  expect(draft.date).toBe('');
  expect(draft.lines[0]).toMatchObject({destination:'',packageCount:'4',receiptQuantity:'4',packSize:'',packUnit:''});
  expect(draft.lines[1]).toMatchObject({destination:'expense',receiptKind:'deposit',packageCount:''});
  expect(draft.lines[2].packageCount).toBe('');
});

it('prepares a single weighed package only for consistent explicitly measured OCR evidence', () => {
  const items = [
    {kind:'product',description:'Fixture vegetables',quantity:0.375,unit:'kg',unitPriceCents:400,amountCents:150},
    {kind:'product',description:'Fixture drink',quantity:0.625,unit:'l',unitPriceCents:240,amountCents:150},
    {kind:'product',description:'Fixture spice',quantity:25,unit:'g',unitPriceCents:2,amountCents:50},
    {kind:'product',description:'Fixture extract',quantity:50,unit:'ml',unitPriceCents:3,amountCents:150},
    {kind:'product',description:'Fixture mixed rate',quantity:250,unit:'g',unitPriceUnit:'kg',unitPriceCents:600,amountCents:150},
    {kind:'product',description:'Fixture inconsistent',quantity:0.25,unit:'kg',unitPriceCents:400,amountCents:120},
    {kind:'product',description:'Fixture conflict',quantity:0.25,unit:'kg',unitPriceCents:400,amountCents:100, quantityConflict:{quantity:0.25}},
    {kind:'product',description:'Fixture wrong dimension',quantity:0.25,unit:'kg',unitPriceUnit:'l',unitPriceCents:400,amountCents:100}
  ];
  const lines=createNormalizedReceiptDraft({retailer:'REWE',date:'2026-03-16',totalCents:970,items}).lines;
  expect(lines.map(l=>[l.packageCount,l.packSize,l.packUnit])).toEqual([
    ['1','375','g'],['1','625','ml'],['1','25','g'],['1','50','ml'],['1','250','g'],['','',''],['','',''],['','','']
  ]);
  expect(lines.every(l=>l.destination===''&&l.productId==='')).toBe(true);
  expect(lines[0].receiptMeasured).toEqual({size:'375',unit:'g'});
});
