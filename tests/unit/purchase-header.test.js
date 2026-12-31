import { describe, expect, test } from 'vitest';
import { createPurchaseHeader } from '../../src/domain/purchaseHeader.js';

const rice = {
  id: 'rice', description: 'Rice', productId: 'product-1', locationId: 'location-1',
  packageCount: 3, packSize: 500, packUnit: 'g', amountCents: 450,
  onOffer: true, referenceAmountCents: 600
};
const snack = { id: 'snack', description: 'Sandwich', amountCents: 350 };
const base = {
  id: 'purchase-1', date: '2026-12-01', store: 'Rewe', retailerId: 'retailer-1',
  totalCents: 700, couponCents: 100, lines: [rice, snack]
};

describe('purchase header reconciliation', () => {
  test('reconciles mixed purchases without allocating global coupons', () => {
    const result = createPurchaseHeader(base);
    expect(result.totalCents).toBe(700);
    expect(result.couponCents).toBe(100);
    expect(result.lines.map(line => line.amountCents)).toEqual([450, 350]);
    expect(result.lines.map(line => line.savingsCents)).toEqual([150, null]);
    expect(result.currency).toBe('EUR');
    expect(rice).not.toHaveProperty('savingsCents');
  });

  test('defaults to no coupon', () => {
    const { couponCents: _couponCents, ...purchase } = base;
    expect(createPurchaseHeader({ ...purchase, totalCents: 800 }).couponCents).toBe(0);
  });

  test('accepts a fully discounted purchase', () => {
    expect(createPurchaseHeader({ ...base, couponCents: 800, totalCents: 0 }).totalCents).toBe(0);
  });

  test.each([
    { totalCents: 701 }, { totalCents: -1 }, { totalCents: 700.5 },
    { couponCents: -1 }, { couponCents: 100.5 }, { couponCents: 801, totalCents: 0 },
    { currency: 'USD' }, { id: '' }, { date: '' }, { retailerId: undefined },
    { lines: [] }, { lines: [rice, rice], totalCents: 800 },
    { lines: [{ ...rice, amountCents: -1 }, snack] }
  ])('rejects invalid purchase: %j', fields => {
    expect(() => createPurchaseHeader({ ...base, ...fields })).toThrow();
  });

  test('rejects subtotal overflow', () => {
    expect(() => createPurchaseHeader({
      ...base, lines: [{ ...rice, amountCents: Number.MAX_SAFE_INTEGER }, snack]
    })).toThrow(RangeError);
  });

  test('rejects aggregate savings overflow', () => {
    const free = { ...rice, amountCents: 0, referenceAmountCents: Number.MAX_SAFE_INTEGER };
    expect(() => createPurchaseHeader({
      ...base, lines: [free, { ...free, id: 'second' }], totalCents: 0, couponCents: 0
    })).toThrow(RangeError);
  });
});

test('invoice keeps payment split and deposit return separate from product price, rejects non-invoice use',()=>{
  const invoice={source:'rewe-delivery',bonusCents:100,cardCents:600};
  const refund={id:'return',description:'Fixture deposit return',amountCents:-100,invoiceAdjustment:'deposit-return'};
  const input={...base,id:'a3333333-1111-5111-8111-333333333333',invoice,couponCents:0,lines:[rice,snack,refund]};
  expect(createPurchaseHeader(input)).toMatchObject({totalCents:700,invoice,lines:[{amountCents:450},{amountCents:350},{amountCents:-100,productId:null,invoiceAdjustment:'deposit-return'}]});
  expect(()=>createPurchaseHeader({...input,invoice:undefined})).toThrow();
  expect(()=>createPurchaseHeader({...input,invoice:{...invoice,cardCents:599}})).toThrow();
  expect(()=>createPurchaseHeader({...input,invoice:{...invoice,rawInvoiceId:'private'}})).toThrow();
  expect(()=>createPurchaseHeader({...input,lines:[rice,snack,{...refund,productId:'product-1'}]})).toThrow();
});
