import { test, expect } from 'vitest';
import { createPurchaseHeader } from '../../src/domain/purchaseHeader.js';
import { purchasePackageCandidates, buildPurchasePackageCorrection, isPurchasePackageCorrection } from '../../src/domain/purchasePackageCorrection.js';
import { collectShoppingObservations, shoppingRecommendationSourceCurrent } from '../../src/domain/shoppingOptimizer.js';
import { createRecipeCostContext, estimateRecipeCost } from '../../src/features/recipes/recipeCost.js';
import { productPriceTimeline } from '../../src/domain/productPriceTimeline.js';
import { projectNormalizedOffers } from '../../src/features/catalog/normalizedOffers.js';
import { recordedPriceIndex, estimatedLine } from '../../src/features/spending/budgetAnalytics.js';

const product = { id: 'product-1', name:'Fixture beverage', packSize: 500, packUnit: 'ml' };
const line = (id, packSize, amountCents, extra = {}) => ({ id, description: 'Fixture beverage', productId: product.id,
  locationId: 'loc-1', packageCount: 4, packSize, packUnit: 'ml', amountCents, onOffer: false, ...extra });
const purchase = (id, date, lines) => createPurchaseHeader({ id, date, store: 'Fixture retailer', retailerId: null,
  totalCents: lines.reduce((sum, item) => sum + item.amountCents, 0), lines });
const wrong = purchase('wrong', '2026-03-16', [line('a', 1000, 396), line('b', 1000, 800)]);
const different = purchase('different', '2026-03-15', [line('a', 750, 800)]);
const ignored = purchase('void', '2026-03-17', [line('a', 500, 300)]);
const data = { storageVersion: 2, products: [product], purchases: [wrong, different, ignored], retailers: [] };

test('only explicit confirmed rows are corrected; preview uses actual paid quantity and excludes voids', () => {
  const rows = purchasePackageCandidates(data, new Set(['void']), product.id, '2026-03-17');
  expect(rows).toHaveLength(3);
  const a = rows.find(row => row.purchase.id === 'wrong' && row.line.id === 'a');
  expect(buildPurchasePackageCorrection(product.id, rows, {})).toBeNull();
  const request = buildPurchasePackageCorrection(product.id, rows, { [a.key]: { packSize: '500', packUnit: 'ml' } });
  expect(request).toEqual({ productId: product.id, purchases: [{ expected: wrong, changes: [{ id: 'a', packSize: 500, packUnit: 'ml' }] }] });
  expect(isPurchasePackageCorrection(request)).toBe(true);
  expect(isPurchasePackageCorrection({ ...request, purchases: [{ ...request.purchases[0], changes: [{id:'a',packSize:500,packUnit:'ml',amountCents:0}] }] })).toBe(false);
  expect(buildPurchasePackageCorrection(product.id, rows, { [a.key]: { packSize: '1000', packUnit: 'ml' } })).toBeNull();
  expect(buildPurchasePackageCorrection(product.id, rows, { [a.key]: { packSize: '0,5', packUnit: 'pieces' } })).toBeNull();
  expect(buildPurchasePackageCorrection(product.id, rows, { [a.key]: { packSize: '0.00000000000000001', packUnit: 'ml' } })).toBeNull();

  const corrected = { ...wrong, lines: [{ ...wrong.lines[0], packSize: 500 }, wrong.lines[1]] };
  const effective = { ...data, purchases: [corrected, different, ignored] };
  const timeline = productPriceTimeline({ data: effective, pricing: new Map(), voided: new Set(['void']), today:'2026-03-17' });
  expect(timeline.find(row => JSON.parse(row.key)[1] === 'wrong' && JSON.parse(row.key)[2] === 'a').unitCents).toBe(198);
  expect(projectNormalizedOffers([product], new Map(), timeline)[0]).toMatchObject({ bestPrice: 0.99 });
  expect(timeline.find(row => JSON.parse(row.key)[1] === 'different').packSize).toBe(750);
  const index = recordedPriceIndex([corrected, different]);
  expect(estimatedLine(index, { productId:product.id, quantity:1000,unit:'ml' }, '2026-03-16').amountCents).toBe(199);
});
test('corrected quantities propagate to recipe cost and shopping estimates; the accepted note remains but is no longer a quote', () => {
  const resolved = { ...data, householdId:'home', purchases:[wrong] };
  const corrected = { ...wrong, lines:[{ ...wrong.lines[0],packSize:500 },wrong.lines[1]] };
  const next = { ...resolved,purchases:[corrected] };
  const opts = { householdId:'home', confirmed:true, voided:new Set(), cutoff:'2026-03-16' };
  const meal = { id:'fixture',name:'Fixture beverage recipe',recipeServings:2,recipeIngredients:[{ name:'Fixture beverage',productId:product.id,qty:1000,unit:'ml' }] };
  expect(estimateRecipeCost(meal,createRecipeCostContext(resolved,opts))).toMatchObject({ amountCents:150,perServingCents:75 });
  // Offers displays the normalized usual price rounded to cents per 500 ml.
  // 1196 cents / 6000 ml * 500 ml rounds to 100 cents, so 1 l costs 200.
  expect(projectNormalizedOffers([product],new Map(),productPriceTimeline({data:next,pricing:new Map(),voided:new Set(),today:opts.cutoff}))[0].usualPrice).toBe(1);
  expect(estimateRecipeCost(meal,createRecipeCostContext(next,opts))).toMatchObject({ amountCents:200,perServingCents:100 });
  const pricing=new Map([[product.id,{usualCents:125,targetCents:0,observations:[]}]]);
  for(const snapshot of [resolved,next]) expect(estimateRecipeCost(meal,createRecipeCostContext(snapshot,{...opts,pricing}))).toMatchObject({amountCents:250,perServingCents:125});
  const correctedObservation = collectShoppingObservations(next,new Map(),new Set(),'2026-03-16')
    .find(row => row.referenceId === 'a');
  expect(correctedObservation).toMatchObject({ size:500,unitCents:198 });
  const plan = { source:'purchase',purchaseId:wrong.id,referenceId:'a', productId:product.id,
    observedOn:wrong.date,shop:wrong.store,packageSize:1000,unit:'ml',packages:2,estimatedCents:198 };
  expect(shoppingRecommendationSourceCurrent(plan,resolved,new Set())).toBe(true);
  expect(shoppingRecommendationSourceCurrent(plan,next,new Set())).toBe(false);
  expect(shoppingRecommendationSourceCurrent(plan,resolved,new Set([wrong.id]))).toBe(false);
  expect(shoppingRecommendationSourceCurrent(plan,resolved,null)).toBe(false);
  expect(plan.packageSize).toBe(1000);
  expect(shoppingRecommendationSourceCurrent({ ...plan, packageSize:500 },next,new Set())).toBe(true);
});

test('rejects duplicate selections, unrelated products, unsupported units, unavailable snapshots and sub-nanounit sizes',()=>{
  const rows=purchasePackageCandidates(data,new Set(['void']),product.id,'2026-03-17');
  const a=rows.find(row=>row.purchase.id==='wrong'&&row.line.id==='a');
  const request=buildPurchasePackageCorrection(product.id,rows,{[a.key]:{packSize:'500',packUnit:'ml'}});
  expect(isPurchasePackageCorrection({...request,productId:'another'})).toBe(false);
  expect(isPurchasePackageCorrection({...request,purchases:[request.purchases[0],request.purchases[0]]})).toBe(false);
  expect(isPurchasePackageCorrection({...request,purchases:[{...request.purchases[0],changes:[request.purchases[0].changes[0],request.purchases[0].changes[0]]}]})).toBe(false);
  expect(buildPurchasePackageCorrection(product.id,rows,{[a.key]:{packSize:'500',packUnit:'kg'}})).toBeNull();
  expect(buildPurchasePackageCorrection(product.id,rows,{[a.key]:{packSize:'0.000000000001',packUnit:'ml'}})).toBeNull();
  expect(purchasePackageCandidates(data,null,product.id,'2026-03-17')).toEqual([]);
  expect(purchasePackageCandidates(data,new Set(),product.id,'2026-03-14')).toEqual([]);
});
