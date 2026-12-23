import { describe, expect, it } from 'vitest';
import { collectShoppingObservations, isShoppingRecommendationMutation, optimizeShopping, physicalAmount,
  planShoppingRecommendation, shoppingRequirementsForOptimizer, visibleShoppingRecommendation } from '../../src/domain/shoppingOptimizer.js';

const today = '2026-12-23';
const row = (id, name, qty = 1, unit = null) => ({ id, name, qty, unit, done: false, auto: false });
const product = (id, name, packSize = 500, packUnit = 'g') =>
  ({ id, name, packSize, packUnit, stockUnit: 'packages' });
const observation = (id, shop, amountCents, size = 500, unit = 'g', date = today) =>
  ({ id, shop, size, unit, date, amountCents });
const baseData = (shopping = [row('rice', 'Rice'), row('beans', 'Beans')]) => ({
  storageVersion: 2, householdId: 'home', stock: [], retailers: [], purchases: [], shopping,
  products: [product('p-rice', 'Rice'), product('p-beans', 'Beans')]
});
const pricing = new Map([
  ['p-rice', { usualCents: 500, targetCents: 250, observations: [
    observation('1', 'A', 100), observation('2', 'B', 300)] }],
  ['p-beans', { usualCents: 400, targetCents: 250, observations: [
    observation('3', 'A', 400), observation('4', 'B', 100)] }]
]);
const run = (data = baseData(), options = {}) => optimizeShopping({
  data, items: data.shopping, pricing, voided: new Set(), today, ...options
});

describe('shopping optimizer', () => {
  it('normalizes kg and litres and never compares different unit dimensions', () => {
    expect(physicalAmount(1.25, 'kg')).toEqual({ qty: 1250, unit: 'g' });
    expect(physicalAmount(0.75, 'l')).toEqual({ qty: 750, unit: 'ml' });
    expect(physicalAmount(1.5, 'Stk')).toBeNull();
    expect(physicalAmount(3, 'cups')).toBeNull();
    const data = baseData([row('rice', 'Rice', 2, 'l')]);
    expect(run(data).options[0].reason).toBe('unknownQuantity');
  });

  it('keeps explicit physical piece quantities distinct from unlinked package counts', () => {
    const data = baseData([row('rice','Rice',3,'pieces')]);
    data.products[0]=product('p-rice','Rice',6,'pieces');
    const prices=new Map([['p-rice',{observations:[observation('a','A',300,6,'pieces')]}]]);
    expect(run(data,{pricing:prices}).single.lines[0]).toMatchObject({required:3,packages:1,excess:3,assumedPackages:false});
    data.shopping[0].qty=1.5;
    expect(run(data,{pricing:prices}).options[0].reason).toBe('unknownQuantity');
    data.shopping[0].qty=3;
    data.shopping[0].unit=null;
    expect(run(data,{pricing:prices}).single.lines[0]).toMatchObject({required:18,packages:3,excess:0,assumedPackages:true});
  });

  it('uses nominal decimal amounts at boundaries rather than adding a spurious fourth package', () => {
    const data=baseData([row('rice','Rice',3)]);
    data.products[0]=product('p-rice','Rice',0.07,'g');
    const prices=new Map([['p-rice',{observations:[observation('a','A',100,0.07)]}]]);
    expect(run(data,{pricing:prices}).single.lines[0]).toMatchObject({required:0.21,packages:3,amount:0.21,excess:0,total:300});
    expect(physicalAmount(1.001,'kg')).toEqual({qty:1001,unit:'g'});
  });

  it('rounds purchasable package counts, totals, excess and target-price estimate', () => {
    const data = baseData([row('rice', 'Rice', 750, 'g')]);
    const options = run(data, { pricing: new Map([['p-rice', { usualCents: 500, targetCents: 200, observations: [
      observation('one', 'A', 110, 0.4, 'kg')
    ] }]]) });
    expect(options.single.lines[0]).toMatchObject({ required: 750, packages: 2, amount: 800, total: 220,
      excess: 50, bulk: 'uncertain', targetMet: true, estimatedSavings: 580 });
    expect(options.single.total).toBe(220);
  });

  it('compares one-store and multi-store baskets with extra-trip cost and allowable stores', () => {
    const result = run(undefined, { extraTripCents: 100 });
    expect(result.single).toMatchObject({ stores: ['b'], total: 400, subtotal: 400, missing: [] });
    expect(result.multi).toMatchObject({ stores: ['a','b'], total: 300, subtotal: 200, trips: 100 });
    expect(run(undefined, { extraTripCents: 300 }).multi.total).toBe(500);
    expect(run(undefined, { maxStores: 1 }).multi).toBeNull();
    const restricted = run(undefined, { allowedStores: new Set(['a']) });
    expect(restricted.single.total).toBe(500);
    expect(restricted.multi).toBeNull();
  });

  it('finds a complete but more expensive multi-store option when a single store dominates', () => {
    const prices = new Map([['p-rice',{observations:[observation('a','A',100),observation('b','B',300)]}],
      ['p-beans',{observations:[observation('c','A',100),observation('d','B',200)]}]]);
    const result = run(undefined,{pricing:prices,extraTripCents:100});
    expect(result.single.total).toBe(200);
    expect(result.multi).toMatchObject({total:400,stores:['a','b'],missing:[]});
  });

  it('never counts unknown or stale prices as zero or supplies a false complete basket', () => {
    const data = baseData([...baseData().shopping, row('unknown','Unknown')]);
    const stalePricing = new Map([...pricing, ['p-beans', { observations: [observation('old','A',1,500,'g','2026-11-01')] }]]);
    const result = run(data, { pricing: stalePricing });
    expect(result.single.lines).toHaveLength(1);
    expect(result.single.missing.map(line => line.item.id)).toEqual(['beans','unknown']);
    expect(result.options[1]).toMatchObject({ reason: 'stale', available: [expect.objectContaining({
      observation: expect.objectContaining({ fresh: false, ageDays: 52 })
    })] });
    expect(result.options[2].reason).toBe('unknownProduct');
  });

  it('uses the latest comparable package observation and deterministic ties', () => {
    const data = baseData([row('rice','Rice')]);
    const source = [observation('old','A',20,500,'g','2026-12-01'), observation('new','A',200),
      observation('tie-z','A',200), observation('tie-b','B',200), observation('sameDayHigh','A',250)];
    const map = new Map([['p-rice', { observations: source }]]);
    expect(run(data, { pricing: map }).single.lines[0].observation.referenceId).toBe('tie-b');
    expect(run(data, { pricing: new Map([['p-rice',{ observations: [...source].reverse() }]]) }).single.total).toBe(200);
    expect(collectShoppingObservations(data, map, new Set(), today).find(entry => entry.retailer.key === 'a').referenceId)
      .toBe('sameDayHigh');
  });

  it('normalizes historical receipt package counts, excludes voided/unknown accounting status, aliases and coupons', () => {
    const data = baseData([row('rice','Rice',2)]);
    data.retailers = [{ id: 'retailer-1', name: 'Super A', aliases: ['A Market'] }];
    data.purchases = [{ id: 'purchase1', store: 'A Market', date: today, couponCents: 90, lines: [
      { id: 'line', productId: 'p-rice', packageCount: 3, packSize: 500, packUnit: 'g', amountCents: 301 }
    ] }];
    const result = run(data, { pricing: new Map() });
    expect(result.single.lines[0]).toMatchObject({ packages: 2, total: 201,
      observation: { source: 'purchase', retailer: { key: 'retailer-1', label: 'Super A' } } });
    expect(run(data, { pricing: new Map(), voided: new Set(['purchase1']) }).single).toBeNull();
    expect(run(data, { pricing: new Map(), voided: null }).single).toBeNull();
  });

  it('uses stock-linked counts and rejects ambiguous or overlapping requirements', () => {
    const data = baseData([row('rice','Rice'), { ...row('auto:s','Rice',2,'Packungen'), auto: true, stockId: 's' }]);
    data.stock = [{ id: 's', productId: 'p-rice', closed: 1, opened: 0 }];
    expect(shoppingRequirementsForOptimizer(data, data.shopping)).toEqual([
      expect.objectContaining({ reason: 'overlap' }),
      expect.objectContaining({ reason: 'overlap', required: 1000, assumedPackages: true })
    ]);
    data.products.push(product('p-duplicate','Rice'));
    expect(shoppingRequirementsForOptimizer(data, [data.shopping[0]])[0].reason).toBe('ambiguous');
  });

  it('excludes packages exceeding free space or reliable consumption before prospective expiry', () => {
    const data = baseData([row('rice','Rice', 750, 'g')]);
    data.stock = [{ id: 's', productId:'p-rice', closed: 1, opened: 0 }];
    const map = new Map([['p-rice', { observations: [observation('large','A',50,1000), observation('small','A',100,250)] }]]);
    const capacity = run(data, { pricing: map, limits: new Map([['rice', { space: '750' }]]) });
    expect(capacity.single.lines[0]).toMatchObject({ packages: 3, amount: 750, total: 300, excess: 0 });
    const rules = new Map([['s',{ stockUnit:'packages', enabled:true, startDate:today, quantity:1, interval:1,
      intervalUnit:'week', minimumStock:0, processedOccurrences:0 }]]);
    const expiry = run(data, { pricing: map, forecastRules: rules,
      limits: new Map([['rice', { space: '2000', expiry: '2026-12-24' }]]) });
    expect(expiry.single.lines[0]).toMatchObject({ packages: 3, amount: 750, excess: 0 });
    expect(expiry.options[0].available.find(line => line.observation.referenceId === 'large').bulk).toBe('blocked');
    expect(run(data, { pricing: map, limits: new Map([['rice',{ space:'0' }]]) }).options[0].reason).toBe('quantityConstraint');
  });

  it('produces an advisory plan for an existing item without changing any shopping decision', () => {
    const data = baseData();
    const original = JSON.stringify(data);
    const line = run(data).single.lines[0];
    const plan = planShoppingRecommendation(line);
    expect(plan).toMatchObject({ id: line.item.id, expected: line.item, expectedPlan: null,
      plan: { shopping: line.item, packages: 1, source: 'catalog' } });
    expect(isShoppingRecommendationMutation({ entries: [plan] })).toBe(true);
    expect(isShoppingRecommendationMutation({ entries: [plan, plan] })).toBe(false);
    expect(visibleShoppingRecommendation(line.item, line.item, plan.plan)).toEqual(plan.plan);
    expect(visibleShoppingRecommendation(line.item, { ...line.item, qty: 3 }, plan.plan)).toBeNull();
    expect(visibleShoppingRecommendation({ ...line.item, checked:true },line.item,plan.plan)).toBeNull();
    expect(planShoppingRecommendation({ ...line, item: { ...line.item, auto:true } })).toBeNull();
    expect(JSON.stringify(data)).toBe(original);
  });
});
