import { describe, expect, it } from 'vitest';
import { shoppingForecast, shoppingBudgetImpact } from '../../src/features/shopping/shoppingForecast.js';

const today = '2026-12-29';
const products = [
  { id: 'rice', name: 'Rice', categoryId: 'food', packSize: 500, packUnit: 'g' },
  { id: 'soap', name: 'Soap', categoryId: 'household', packSize: 1, packUnit: 'pieces' }
];
const items = [
  { id: 'r', productId: 'rice', name: 'Rice', qty: 750, unit: 'g' },
  { id: 's', productId: 'soap', name: 'Soap', qty: 1, unit: 'pieces' }
];
const data = { storageVersion: 2, householdId: 'test', products, categories: [{id:'food'}, {id:'household'}], shopping:items, stock:[], purchases:[], retailers:[] };
const pricing = new Map([
  ['rice', { observations: [{id:'1',date:today,shop:'A',amountCents:200,size:500,unit:'g'}] }],
  ['soap', { observations: [{id:'2',date:today,shop:'A',amountCents:200,size:1,unit:'pieces'}, {id:'3',date:today,shop:'B',amountCents:100,size:1,unit:'pieces'}] }]
]);
const promotion = { id:'offer',productId:'rice',date:today,shop:'A',amountCents:150,size:500,unit:'g',
  active:true,validFrom:today,validUntil:today,source:'Flyer' };
const run = (options = {}) => shoppingForecast({data,items,pricing,voided:new Set(),today,promotions:[promotion],...options});
const settings = { monthly: {'2026-12':1000}, classification:{categories:{food:'food',household:'household'},expenses:{}} };
const purchase = { id:'p',date:today,totalCents:500,couponCents:0,lines:[{id:'p1',productId:'rice',amountCents:500}] };
const impact = (forecast, options={}) => shoppingBudgetImpact({data,purchases:[purchase],forecast,settings,today,budgetMonth:'2026-12',...options});

describe('shopping forecast', () => {
  it('uses confirmed active promotions and rounds to whole packages; compares retailers', () => {
    const forecast = run();
    expect(forecast.complete).toBe(true);
    expect(forecast.totalCents).toBe(400);
    expect(forecast.single.subtotal).toBe(500);
    expect(forecast.lines[0]).toMatchObject({packages:2,total:300,observation:{source:'promotion'}});
    expect(forecast.stores.map(s=>s.total)).toEqual([300,100]);
    expect(run({preferred:'single'}).totalCents).toBe(500);
  });
  it('excludes expired, future, inactive or unverified promotions and stale historical prices', () => {
    for(const invalid of [{validFrom:'2026-12-30'},{validUntil:'2026-12-28'},{active:false},{source:''},{date:'2026-12-30'}]) {
      expect(run({promotions:[{...promotion,...invalid}]}).totalCents).toBe(500);
    }
    const result = run({promotions:[], pricing: new Map([['rice',{observations:[{...pricing.get('rice').observations[0],date:'2026-10-01'}]}]])});
    expect(result.complete).toBe(false);
    expect(result.totalCents).toBeNull();
  });
  it('does not count checked, done, overlapping or ambiguous quantities', () => {
    expect(run({items:[{...items[0],checked:true},{...items[1],done:true}]}).totalCents).toBe(0);
    const result = run({items:[...items,{...items[0],id:'duplicate'}]});
    expect(result.complete).toBe(false);
    expect(result.totalCents).toBe(100);
    expect(result.missing.map(r=>r.reason)).toEqual(['overlap','overlap']);
  });
  it('deducts only classified food from the current confirmed budget', () => {
    expect(impact(run())).toEqual({status:'complete',knownFoodCents:300,remainingCents:200});
    expect(impact(run(),{settings:{...settings,monthly:{'2026-12':100}}})).toMatchObject({remainingCents:-700});
    expect(impact(run(),{budgetMonth:'2026-11'})).toEqual({status:'notCurrent'});
    expect(impact(run(),{settings:{monthly:{}}})).toEqual({status:'noBudget'});
  });
  it('withholds full balance for unknown groups, unallocated coupons and missing food prices', () => {
    expect(impact(run(),{settings:{...settings,classification:{categories:{food:'food'},expenses:{}}}}).status).toBe('partial');
    expect(impact(run(),{purchases:[{...purchase,totalCents:400,couponCents:100}]}).status).toBe('partial');
    expect(impact(run({pricing:new Map(),promotions:[]})).status).toBe('partial');
    expect(impact(run({pricing:new Map([['rice',pricing.get('rice')]])})).status).toBe('complete');
  });
});
