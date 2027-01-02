import { recordedPriceIndex, recipeEstimate } from '../spending/budgetAnalytics.js';
import { productPriceTimeline } from '../../domain/productPriceTimeline.js';
import { projectNormalizedOffers } from '../catalog/normalizedOffers.js';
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
  const usualPrices = new Map(projectNormalizedOffers(data.products ?? [], pricing, history)
    .filter(product => Number.isSafeInteger(Math.round(product.usualPrice * 100)) && product.usualPrice > 0)
    .map(product => [product.id, { amountCents: Math.round(product.usualPrice * 100),
      packSize: product.normalizedProduct.packSize, packUnit: product.normalizedProduct.packUnit }]));
  const averageItemWeights = new Map((data.products ?? [])
    .filter(product => product.packUnit === 'g' && Number.isFinite(product.averageItemGrams) &&
      product.averageItemGrams > 0 && product.averageItemGrams <= Number.MAX_SAFE_INTEGER)
    .map(product => [product.id, product.averageItemGrams]));
  return { data, cutoff, usualPrices, averageItemWeights, index: recordedPriceIndex(purchases) };
}

export function estimateRecipeCost(meal, context, servings) {
  if (!context || !meal || isFreezerIngredient(meal)) return null;
  return recipeEstimate(meal, context.data, context.index, context.cutoff, servings, context.usualPrices, context.averageItemWeights);
}
