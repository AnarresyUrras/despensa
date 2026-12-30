import { canonicalPackageMeasure } from '../../domain/packageMeasure.js';

// Treat printed package metadata as a suggestion, not an inventory write.
// Only a single explicit weight/volume at the end of the reviewed name is
// unambiguous. Never infer quantity from the receipt price or product name.
export function receiptPackageSuggestion(description) {
  const text = String(description ?? '').trim();
  const match = /(?:^|\s)(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l)$/iu.exec(text);
  if (!match || /\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l)\b/iu.test(text.slice(0, match.index)) || /(?:\d\s*[x×]\s*|\d\s*[-–]\s*)$/iu.test(text.slice(0, match.index).trim())) return {};
  const measure = canonicalPackageMeasure(match[1], match[2].toLowerCase());
  return measure ? { packSize: String(measure.size), packUnit: measure.unit } : {};
}
const comparable = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de');
export function matchingReceiptProducts(line, products) {
  const name = comparable(line.description);
  const ean = String(line.ean ?? '').trim();
  return products.filter(product => (name && comparable(product.name) === name) || (ean && product.ean === ean));
}

// A linked line in a confirmed purchase is already an explicit association.
// Restrict aliases to the known retailer and preserve contradictory evidence,
// including links to a removed product, rather than silently selecting a match.
function receiptMatch(line, store, data) {
  const products = data.products ?? [];
  const ids = new Set(matchingReceiptProducts(line, products).map(product => product.id));
  const name = comparable(line.description);
  const shop = comparable(store);
  if (name && shop && shop !== 'andere') {
    const retailers = (data.retailers ?? []).filter(retailer =>
      [retailer.name, ...(retailer.aliases ?? [])].some(alias => comparable(alias) === shop));
    if (retailers.length === 1) {
      for (const purchase of data.purchases ?? []) {
        if (purchase.retailerId !== retailers[0].id) continue;
        for (const historical of purchase.lines ?? []) {
          if (historical.productId && comparable(historical.description) === name) ids.add(historical.productId);
        }
      }
    }
  }
  return { ids, products: products.filter(product => ids.has(product.id)) };
}

export function getReceiptProductCandidates(line, store, data) {
  return receiptMatch(line, store, data).products;
}

export function isCurrentReceiptSuggestion(line, store, data) {
  if (!line.suggestedProductId) return true;
  const match = receiptMatch(line, store, data);
  return match.ids.size === 1 && match.products.length === 1 && match.products[0].id === line.productId;
}

function packageDefaults(line, product, data) {
  const explicit = line.packMetadataSource && line.packMetadataSource !== 'product-default';
  if (explicit || (!line.packMetadataSource && ((line.packSize !== '' && line.packSize != null) || line.packUnit))) return {};
  const printed = receiptPackageSuggestion(line.description);
  if (printed.packSize) return { ...printed, packMetadataSource: 'receipt-name' };
  const measure = canonicalPackageMeasure(product.packSize, product.packUnit);
  const observed = (data.purchases ?? []).flatMap(purchase => purchase.lines ?? []).filter(item => item.productId === product.id);
  // Repeatedly different purchased sizes are not a stable package default.
  const conflicting = observed.some(item => {
    const previous = canonicalPackageMeasure(item.packSize, item.packUnit);
    return previous && measure && (previous.size !== measure.size || previous.unit !== measure.unit);
  });
  return { packSize: measure && !conflicting ? measure.size : '', packUnit: measure && !conflicting ? measure.unit : '', packMetadataSource: 'product-default' };
}

export function receiptProductAssignment(line, product, data) {
  const locationIds = new Set((data.locations ?? []).map(location => location.id));
  const defaultLocation = locationIds.has(product.defaultLocationId) ? product.defaultLocationId : '';
  return { destination: 'existing', productId: product.id, locationId: defaultLocation, ...packageDefaults(line, product, data), allowNewVariant: false };
}

export function prefillReceiptLine(line, store, data) {
  if (line.destination !== '' || line.receiptKind || line.productId) return line;
  const matches = receiptMatch(line, store, data);
  if (matches.ids.size !== 1 || matches.products.length !== 1) return line;
  return { ...line, ...receiptProductAssignment(line, matches.products[0], data), suggestedProductId: matches.products[0].id };
}
