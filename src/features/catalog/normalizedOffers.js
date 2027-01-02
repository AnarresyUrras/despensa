import { parseRecipeSpoonGramsDraft, validRecipeSpoonGrams } from '../../domain/recipeSpoonGrams.js';
import { validPreparedYield, preparedLitersForPack } from '../../domain/preparedYield.js';
import { isReservedPantryLocationName } from '../../domain/pantryLocationRename.js';
import { estimatedUsualRetailer, isUsualRetailerLabel, knownUsualRetailer } from './usualRetailer.js';

const unitToWire = { g: 'g', ml: 'ml', Stk: 'pieces' };
const emptyOffer = () => ({ usualCents: 0, targetCents: 0, observations: [] });
const productPattern = /^product-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const wireUnits = new Set(['g', 'ml', 'pieces']);

export function catalogCents(value) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/u.exec(String(value ?? '').trim());
  if (!match) return null;
  const amount = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(amount) ? amount : null;
}

export function projectNormalizedOffers(products, pricing, timeline) {
  const byProduct = new Map();
  for (const row of timeline ?? []) {
    if (!byProduct.has(row.productId)) byProduct.set(row.productId, []);
    byProduct.get(row.productId).push(row);
  }
  return products.map(product => {
    const offer = pricing?.get(product.id) ?? null;
    const packUnit = product.packUnit ?? 'pieces';
    const observations = (offer?.observations ?? []).filter(entry => entry.unit === packUnit);
    const comparable = observations.filter(entry => !product.packSize || entry.size === product.packSize);
    const usualCents = offer?.usualCents ?? 0;
    // A real purchase remains visible even after correcting the current
    // physical unit. Its historical quantity must never be reinterpreted.
    const paid = (byProduct.get(product.id) ?? []).filter(row => row.source === 'purchase');
    const positivePaid = paid.filter(row => row.amountCents > 0);
    const manual = (offer?.observations ?? []).map(entry => ({ ...entry, price: entry.amountCents / 100 }));
    const eligible = positivePaid.filter(row => row.packUnit === packUnit && !row.unallocatedCoupon);
    const regular = eligible.filter(row => row.kind === 'regular');
    // When the receipt does not specify whether a price is regular, use the
    // earliest compatible confirmed net line as the initial habitual estimate.
    // Keep this derived from history, so voids and size corrections recalculate
    // it and metadata-only edits do not persist a misleading manual reference.
    const firstPaid = eligible.filter(row => row.kind === 'unknown')
      .sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key))[0];
    const regularCents = product.packSize && regular.length
      ? regular.reduce((sum, row) => sum + row.amountCents, 0) /
        regular.reduce((sum, row) => sum + row.packSize * row.packageCount, 0) * product.packSize
      : product.packSize && firstPaid ? firstPaid.amountCents / (firstPaid.packSize * firstPaid.packageCount) * product.packSize : null;
    const knownUsual = usualCents > 0 ? usualCents / 100 : regularCents === null || Math.round(regularCents) < 1 ? null : Math.round(regularCents) / 100;
    const referencePrices = [...observations.filter(row => row.amountCents > 0 && row.size > 0 &&
      product.packSize).map(row => row.amountCents / row.size * product.packSize / 100),
      ...positivePaid.filter(row => product.packSize && row.packUnit === packUnit)
        .map(row => row.amountCents / (row.packSize * row.packageCount) * product.packSize / 100)];
    const paidHistory = paid.filter(row => row.retailer.label && row.packUnit === packUnit).map(row => ({
      id: row.key, date: row.date, shop: row.retailer.label, source: 'purchase',
      price: row.amountCents / row.packageCount / 100, size: row.packSize, unit: row.packUnit,
      amountCents: row.amountCents, packageCount: row.packageCount
    }));
    return {
      ...product,
      normalizedProduct: product,
      offerSnapshot: offer,
      packSize: product.packSize ?? 1,
      unit: packUnit === 'pieces' ? 'Stk' : packUnit,
      packSizeKnown: product.packSize !== null,
      usualPrice: usualCents / 100,
      usualRetailer: usualCents > 0 && isUsualRetailerLabel(offer?.usualRetailer) ? offer.usualRetailer : null,
      bestPrice: (comparable.length ? Math.min(...comparable.map(entry => entry.amountCents)) : usualCents) / 100,
      targetPrice: (offer?.targetCents ?? 0) / 100,
      priceHistory: manual,
      ...(timeline !== undefined ? {
        hasReferencePrice: usualCents > 0 ||
          observations.some(row => row.amountCents > 0) || positivePaid.length > 0,
        usualPrice: knownUsual,
        usualEstimated: usualCents <= 0 && knownUsual !== null,
        ...(usualCents <= 0 && knownUsual !== null ? {
          usualRetailer: estimatedUsualRetailer(regular.length ? regular : [firstPaid])
        } : {}),
        targetPrice: offer?.targetCents > 0 ? offer.targetCents / 100 : null,
        bestPrice: referencePrices.length ? Math.min(...referencePrices) : knownUsual,
        lastPaid: paid[0] ?? null,
        lastPaidComparable: Boolean(product.packUnit && paid[0]?.packUnit === product.packUnit),
        comparisonHistory: [...manual, ...paidHistory].sort((a, b) => a.date.localeCompare(b.date))
      } : {})
    };
  });
}

// Keep exact server rows out of current UI/draft-only fields.
export function observeNormalizedOffer(product) {
  return product?.normalizedProduct ? {
    expectedProduct: structuredClone(product.normalizedProduct),
    expectedOffer: structuredClone(product.offerSnapshot)
  } : null;
}

export function normalizedOfferEdit(observed, draft, id, locations, retailers = []) {
  const old = observed?.expectedProduct ?? null;
  const offer = observed?.expectedOffer ?? emptyOffer();
  const name = String(draft.name ?? '').trim();
  const sizeText = String(draft.packSize ?? '').trim();
  const packSize = sizeText ? Number(sizeText.replace(',', '.')) : null;
  const packUnit = packSize === null ? null : unitToWire[draft.unit];
  const weightText = Object.hasOwn(draft, 'averageItemGrams') ? String(draft.averageItemGrams ?? '').trim() : null;
  const weight = weightText === null || weightText === '' ? null :
    /^\d+(?:[.,]\d+)?$/u.test(weightText) ? Number(weightText.replace(',', '.')) : NaN;
  if (weight !== null && (!Number.isFinite(weight) || weight <= 0 || weight > Number.MAX_SAFE_INTEGER)) return null;
  const usualText = String(draft.usualPrice ?? '').trim();
  const usualCents = catalogCents(usualText);
  const explicitRetailer = Object.hasOwn(draft, 'usualRetailer');
  const usualRetailer = explicitRetailer ? draft.usualRetailer : offer.usualCents === usualCents ? offer.usualRetailer : null;
  if (usualRetailer != null && usualRetailer !== '' && !knownUsualRetailer(usualRetailer, retailers, offer.usualRetailer)) return null;
  if (usualRetailer && !usualCents) return null;
  const targetText = String(draft.targetPrice ?? '').trim();
  const targetCents = targetText ? catalogCents(targetText) : 0;
  const location = locations.find(entry => entry.id === draft.defaultLocationId);
  const defaultLocationId = draft.defaultLocationId || null;
  // An existing product does not require the creation of a pricing sidecar.
  // Blank inputs are not a zero price, and an existing offer may not be erased here.
  const metadataOnly = old !== null && observed.expectedOffer === null && !usualText && !targetText;
  if (!productPattern.test(id) || !name || name.length > 300 || (!metadataOnly && (usualCents === null || usualCents < 1)) ||
      targetCents === null || (packSize !== null && (!Number.isFinite(packSize) || packSize <= 0 ||
      packSize > Number.MAX_SAFE_INTEGER || !packUnit || (packUnit === 'pieces' && !Number.isSafeInteger(packSize)))) ||
      (defaultLocationId !== null && (!location || (defaultLocationId !== old?.defaultLocationId &&
      isReservedPantryLocationName(location.canonicalName ?? location.name))))) return null;

  const ean = old?.ean ?? String(draft.ean ?? '').trim();
  if (!old && !/^\d{0,80}$/u.test(ean)) return null;
  const product = { ...(old ?? { id, categoryId: null, stockUnit: 'packages' }), name, ean,
    stockUnit: old?.stockUnit ?? 'packages', defaultLocationId, packSize, packUnit };
  if (weightText !== null && (weight !== null || Object.hasOwn(old ?? {}, 'averageItemGrams'))) {
    product.averageItemGrams = weight;
  }
  if (Object.hasOwn(draft, 'preparedYieldLiters')) {
    const input = String(draft.preparedYieldLiters ?? '').trim();
    // In the full catalog editor an unchanged field must not reinterpret a
    // package-size correction as a different concentration.
    const previous = preparedLitersForPack(old);
    if (input !== String(previous ?? '')) {
      const liters = input === '' ? null : /^\d+(?:[.,]\d+)?$/u.test(input) ? Number(input.replace(',', '.')) : NaN;
      const evidence = liters === null ? null : { grams: packSize, liters };
      if (!validPreparedYield(evidence) || (evidence && packUnit !== 'g')) return null;
      if (evidence || Object.hasOwn(old ?? {}, 'preparedYield')) product.preparedYield = evidence;
    }
  }
  if (Object.hasOwn(draft,'recipeSpoonGrams')) {
    const evidence=parseRecipeSpoonGramsDraft(draft.recipeSpoonGrams);
    if (evidence===undefined) return null;
    if (evidence || Object.hasOwn(old??{},'recipeSpoonGrams')) product.recipeSpoonGrams=evidence;
  }
  const nextOffer = { ...offer, usualCents, targetCents };
  if (usualRetailer) nextOffer.usualRetailer = usualRetailer;
  else if (Object.hasOwn(offer, 'usualRetailer')) nextOffer.usualRetailer = null;
  return { id, expectedProduct: old, expectedOffer: observed?.expectedOffer ?? null,
    product, offer: metadataOnly ? null : nextOffer };
}

export function catalogPackageChanged({ expectedProduct, product }) {
  return Boolean(expectedProduct && product && (expectedProduct.packSize !== product.packSize ||
    expectedProduct.packUnit !== product.packUnit || expectedProduct.stockUnit !== product.stockUnit));
}

// Package contents belong to the product master, hence all current placements
// share this correction. A complete stock snapshot makes the confirmation
// conditional on those placements still being unchanged at commit time.
export function inspectCatalogPackageCorrection(data, request, includeBlockingStocks = false) {
  if (!catalogPackageChanged(request)) return null;
  const expectedStocks = (data.stock ?? []).filter(stock => stock.productId === request.id)
    .map(stock => structuredClone(stock)).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const { packSize, packUnit } = request.product;
  for (const stock of expectedStocks) {
    if (stock.openedRemaining !== null && (packSize === null || packUnit !== request.expectedProduct.packUnit ||
        stock.openedRemaining > stock.opened * packSize)) {
      return { error: 'catalog.validation.packageRemainder', ...(includeBlockingStocks ? { blockingStocks: expectedStocks.filter(row => row.openedRemaining !== null && (packSize === null || packUnit !== request.expectedProduct.packUnit || row.openedRemaining > row.opened * packSize)) } : {}) };
    }
    if (packSize !== null && (stock.closed + stock.opened) * packSize > Number.MAX_SAFE_INTEGER) {
      return { error: 'catalog.validation.packageCapacity' };
    }
  }
  return { expectedStocks };
}

export function normalizedOfferObservation(product, { shop, draftPrice, id, date, removeId } = {}) {
  const observed = observeNormalizedOffer(product);
  if (!observed) return null;
  const offer = observed.expectedOffer ?? emptyOffer();
  const wireProduct = observed.expectedProduct;
  const stockSize = wireProduct.packSize ?? 1;
  const stockUnit = wireProduct.packUnit ?? 'pieces';
  let next;
  if (removeId) {
    if (!offer.observations.some(observation => observation.id === removeId)) return null;
    next = { ...offer, observations: offer.observations.filter(observation => observation.id !== removeId) };
  } else {
    const amountCents = catalogCents(draftPrice);
    const canonicalShop = String(shop ?? '').trim();
    if (!amountCents || !canonicalShop || canonicalShop.length > 120 || !id || !date) return null;
    if (!observed.expectedOffer && product.hasReferencePrice) return null;
    const usualCents = offer.usualCents || amountCents;
    const targetCents = offer.targetCents;
    next = { ...offer, usualCents, targetCents, observations: [...offer.observations, {
      id, date, shop: canonicalShop, amountCents, size: stockSize, unit: stockUnit
    }].slice(-150) };
  }
  return { id: product.id, ...observed, product: wireProduct, offer: next };
}

export function normalizedOfferStockCommand(data, product) {
  const raw = data.products.find(row => row.id === product.id);
  if (!raw?.stockUnit || !raw.defaultLocationId) return null;
  const location = data.locations.find(row => row.id === raw.defaultLocationId);
  if (!location || isReservedPantryLocationName(location.customName ?? '')) return null;
  const placements = data.stock.filter(row => row.productId === raw.id && row.locationId === location.id);
  if (placements.length > 1 || placements[0]?.freezerBoxId) return null;
  if (placements.length) return {
    action: 'adjust_normalized_closed_stock', payload: { stockId: placements[0].id, delta: 1 }
  };
  return {
    action: 'create_existing_normalized_stock', payload: { productId: raw.id, locationId: location.id,
      stockUnit: raw.stockUnit, packSize: raw.packSize, packUnit: raw.packUnit, closed: 1, opened: 0,
      openedRemaining: null, remainingEstimated: false, min: 0, expiry: '' }
  };
}

export function normalizedOfferPurchaseDraft(product, shop, observation, makeId = () => crypto.randomUUID()) {
  const raw = product.normalizedProduct;
  if (!raw?.stockUnit || typeof shop !== 'string' || !shop.trim() || !Number.isSafeInteger(observation?.amountCents) ||
      observation.amountCents <= 0 || !wireUnits.has(observation.unit) || !Number.isFinite(observation.size) ||
      observation.size <= 0 || (raw.packSize !== null && (raw.packUnit !== observation.unit || raw.packSize !== observation.size))) return null;
  if (observation.source === 'purchase' && (!Number.isSafeInteger(observation.packageCount) || observation.packageCount < 1)) return null;
  const amount = (observation.amountCents / 100).toFixed(2);
  return { id: makeId(), store: shop.trim(), expectedTotal: amount, lines: [{
    id: makeId(), description: raw.name, amount, destination: 'existing', productId: raw.id,
    locationId: raw.defaultLocationId ?? '', packageCount: String(observation.source === 'purchase' ? observation.packageCount : 1), packSize: String(observation.size),
    packUnit: observation.unit, stockUnit: raw.stockUnit ?? 'packages', ean: '', onOffer: ''
  }] };
}

export function isNormalizedCatalogOfferMutation(value) {
  const keys = ['id','expectedProduct','expectedOffer','product','offer'];
  if (!value || !keys.every(key => Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !keys.includes(key) && key !== 'expectedStocks' && key !== 'expectedRecipes') ||
      !productPattern.test(value.id) ||
      [value.expectedProduct, value.product].some(product => product !== null &&
        (product?.id !== value.id || !validPreparedYield(product.preparedYield) || !validRecipeSpoonGrams(product.recipeSpoonGrams) || (Object.hasOwn(product, 'averageItemGrams') &&
          product.averageItemGrams !== null && (!Number.isFinite(product.averageItemGrams) ||
            product.averageItemGrams <= 0 || product.averageItemGrams > Number.MAX_SAFE_INTEGER))))) return false;
  if (Object.hasOwn(value, 'expectedStocks') && (!catalogPackageChanged(value) || !Array.isArray(value.expectedStocks) ||
      value.expectedStocks.some(stock => !stock || typeof stock.id !== 'string' || stock.productId !== value.id) ||
      new Set(value.expectedStocks.map(stock => stock.id)).size !== value.expectedStocks.length)) return false;
  if (Object.hasOwn(value, 'expectedRecipes') && (!value.expectedProduct || !value.product ||
      value.expectedProduct.ean === value.product.ean || !Array.isArray(value.expectedRecipes) ||
      value.expectedRecipes.some(meal => !meal || typeof meal.id !== 'string' || !['ingredients','recipeIngredients'].some(key =>
        Array.isArray(meal[key]) && meal[key].some(row => row?.productId === value.id && row.productEan && row.productEan !== value.product.ean))) ||
      new Set(value.expectedRecipes.map(meal => meal.id)).size !== value.expectedRecipes.length)) return false;
  const validOffer = offer => offer && Number.isSafeInteger(offer.usualCents) && offer.usualCents > 0 &&
    Number.isSafeInteger(offer.targetCents) && offer.targetCents >= 0 &&
    Array.isArray(offer.observations) && offer.observations.length <= 150 &&
    (!Object.hasOwn(offer, 'usualRetailer') || offer.usualRetailer === null || isUsualRetailerLabel(offer.usualRetailer));
  return (value.expectedOffer === null || validOffer(value.expectedOffer)) &&
    (value.product === null ? value.expectedProduct !== null && value.offer === null :
      (value.offer === null ? value.expectedProduct !== null && value.expectedOffer === null : validOffer(value.offer)));
}
