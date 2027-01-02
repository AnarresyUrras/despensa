import { recipeSpoonKey, recipeSpoonMeasure } from './recipeSpoonMeasure.js';
import { preparedLitersForPack } from '../../domain/preparedYield.js';
import { recordedPriceIndex, recipeEstimate } from '../spending/budgetAnalytics.js';
import { productPriceTimeline } from '../../domain/productPriceTimeline.js';
import { projectNormalizedOffers } from '../catalog/normalizedOffers.js';
import { normalizePackageMetadata } from '../../domain/stockPackageRules.js';
import { explicitRecipePackageMeasure, isRecipeAverageCountUnit, explicitAverageCountLabel, recipePieceQuantity } from './recipePackageMeasure.js';
import { parseQuantity } from './ingredientConversion.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';

// Normalized purchase rows arrive through the confirmed server snapshot/RPC
// changes, not pending outbox projections. Require a matching active scope and
// confirmed void sidecar before any purchase-derived cost is exposed.
export function createRecipeCostContext(data, { householdId, confirmed, voided, cutoff, pricing = new Map(), pricingReady = true } = {}) {
  if (data?.storageVersion !== 2) return undefined;
  if (!confirmed || !pricingReady || !(pricing instanceof Map) || !householdId || data.householdId !== householdId || !(voided instanceof Set)) return null;
  // The shared history reader validates receipt currency, header/line
  // reconciliation, immutable product links, duplicate and void guards.
  // Purchase fallback uses actual paid prices, not advertisements.
  const history = productPriceTimeline({ data, pricing, voided, today: cutoff });
  if (!history) return null;
  const purchases = history.filter(row => row.source === 'purchase' && row.amountCents > 0)
    .map(row => ({ date: row.date, lines: [{ productId: row.productId, packUnit: row.packUnit,
      packSize: row.packSize, packageCount: row.packageCount, amountCents: row.amountCents }] }));
  // Use exactly the effective usual price displayed in Offers. Manual prices
  // win over derived regular/initial confirmed purchases, regardless of age.
  const projectedProducts=projectNormalizedOffers(data.products??[],pricing,history);
  const usualPrices = new Map(projectedProducts
    .filter(product => Number.isSafeInteger(Math.round(product.usualPrice * 100)) && product.usualPrice > 0)
    .map(product => [product.id, { amountCents: Math.round(product.usualPrice * 100),
      packSize: product.normalizedProduct.packSize, packUnit: product.normalizedProduct.packUnit }]));
  const averageItemWeights = new Map((data.products ?? [])
    .filter(product => product.packUnit === 'g' && Number.isFinite(product.averageItemGrams) &&
      product.averageItemGrams > 0 && product.averageItemGrams <= Number.MAX_SAFE_INTEGER)
    .map(product => [product.id, product.averageItemGrams]));
  return { data, cutoff, usualPrices, averageItemWeights, projectedProducts:new Map(projectedProducts.map(product=>[product.id,product])), index: recordedPriceIndex(purchases) };
}

export function estimateRecipeCost(meal, context, servings) {
  if (!context || !meal || isFreezerIngredient(meal)) return null;
  return recipeEstimate(meal, context.data, context.index, context.cutoff, servings, context.usualPrices, context.averageItemWeights, true);
}

// Only an existing explicit association is eligible; do not name-match a
// product or assume recipe units/densities. For an incompatible recorded
// package, the recipe/product itself must be corrected deliberately.
export function recipeProductPricePlan(ingredient,context,line){
  if(!ingredient || !context || !line || line.status==='priced' || ['product','servings'].includes(line.reason))return null;
  const productId=ingredient.productId??context.data.stock?.find(row=>row.id===ingredient.stockId)?.productId;
  const product=context.projectedProducts?.get(productId);
  const raw=product?.normalizedProduct;
  const amount=parseQuantity(ingredient.qty);
  if(!raw || !(amount>0) || amount>Number.MAX_SAFE_INTEGER)return null;
  const sourceUnit=String(ingredient.unit??'').trim().toLowerCase();
  const byCount=isRecipeAverageCountUnit(sourceUnit);
  const packageMeasure=explicitRecipePackageMeasure(ingredient);
  const pieceQuantity=recipePieceQuantity(ingredient,raw);
  const physical=packageMeasure ? {packSize:packageMeasure.quantity,packUnit:packageMeasure.unit} :
    pieceQuantity!==null ? {packSize:pieceQuantity,packUnit:'Stk'} :
    normalizePackageMetadata({packSize:amount,packUnit:sourceUnit==='pieces'?'Stk':sourceUnit});
  // Blank count units can use an existing measured piece package; grams
  // still require an explicit average mass. Unknown packs aren't inferred.
  const unknownPack=raw.packSize===null && raw.packUnit===null;
  const spoonKey=recipeSpoonKey(ingredient);
  const spoon=spoonKey && (raw.packUnit==='g' || unknownPack);
  const needsSpoon=spoon && !recipeSpoonMeasure(ingredient,raw);
  const weight=byCount && (raw.packUnit==='g' || unknownPack);
  const preparedVolume = !packageMeasure && physical.packUnit === 'ml' && physical.packSize > 0 && raw.packUnit === 'g';
  const needsYield = preparedVolume && preparedLitersForPack(raw) === null;
  const physicalUnit=physical.packUnit==='Stk'?'pieces':physical.packUnit;
  const measured=physical.packSize!==null && physical.packSize>0;
  const mismatch=measured && !unknownPack && raw.packUnit!==physicalUnit && !weight &&
    !(preparedVolume && !needsYield);
  // A known measured recipe amount with an incompatible catalog unit is
  // actionable. Let the user correct real pack metadata, or the recipe,
  // rather than forcing another association or silently converting units.
  if(!measured && !weight && !spoon)return null;
  const needsWeight=weight && !(Number.isFinite(raw.averageItemGrams)&&raw.averageItemGrams>0);
  const price=!context.usualPrices?.has(productId);
  const pack=unknownPack || mismatch;
  if(!needsWeight && !price && !pack && !needsYield && !needsSpoon)return null;
  const units=pack ? (spoon ? ['g'] : byCount ? (physical.packUnit==='Stk'?['Stk','g']:['g']) : [physical.packUnit]) : undefined;
  return {product,fields:{pack,weight:needsWeight,price,units,restrictWeightToGrams:true,...(needsYield ? {yield:true} : {}),...(needsSpoon ? {spoonWeight:spoonKey} : {}),...(mismatch ? {resolveMismatch:true} : {})},
    ...(needsWeight && explicitAverageCountLabel(ingredient.unit) ? {countUnit:explicitAverageCountLabel(ingredient.unit)} : {}),
    retailers:context.data.retailers??[]};
}
