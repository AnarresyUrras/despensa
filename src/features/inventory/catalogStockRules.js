import { defaultStock } from './stockRules.js';
import { normalizePackageMetadata } from './stockPackageRules.js';

export function catalogPackageMetadata(product) {
  return normalizePackageMetadata({
    packSize: product.packSizeKnown === false ? null : product.packSize,
    packUnit: product.unit
  });
}

function matchesIdentity(stock, product) {
  if (
    stock.ean &&
    product.ean &&
    stock.ean !== product.ean
  ) {
    return false;
  }

  if (
    stock.productId &&
    product.id &&
    stock.productId !== product.id
  ) {
    return false;
  }

  if (
    stock.productId &&
    stock.productId === product.id
  ) {
    return true;
  }

  if (stock.ean && stock.ean === product.ean) {
    return true;
  }

  if (!stock.productId && !stock.ean) {
    return stock.name === product.name;
  }

  return false;
}

function matchesPackage(stock, metadata) {
  const existing = normalizePackageMetadata(stock);

  return existing.packSize === metadata.packSize &&
    existing.packUnit === metadata.packUnit;
}

export function addCatalogProductToStock(
  data,
  product,
  quantity
) {
  if (
    !Number.isSafeInteger(quantity) ||
    quantity <= 0
  ) {
    throw new Error('Invalid package quantity');
  }

  const metadata = catalogPackageMetadata(product);

  const candidates = data.stock.filter(item =>
    item.location === product.defaultLocation &&
    matchesIdentity(item, product)
  );

  const compatible = candidates.filter(item =>
    matchesPackage(item, metadata)
  );

  let stock = compatible.length === 1
    ? compatible[0]
    : undefined;

  if (compatible.length === 0) {
    const legacy = candidates.filter(item =>
      (item.packSize === null ||
        item.packSize === undefined) &&
      (item.packUnit === null ||
        item.packUnit === undefined)
    );

    if (legacy.length === 1) {
      stock = legacy[0];
    }
  }

  if (stock) {
    const total = stock.closed + quantity;

    if (!Number.isSafeInteger(total) || total < quantity) {
      throw new Error('Invalid stock quantity');
    }

    stock.closed = total;

    if (!stock.productId && product.id) {
      stock.productId = product.id;
    }

    if (!stock.ean && product.ean) {
      stock.ean = product.ean;
    }

    const missingPackageMetadata =
      stock.packSize == null &&
      stock.packUnit == null;

    const knownCatalogMetadata =
      metadata.packSize !== null &&
      metadata.packUnit !== null;

    if (missingPackageMetadata && knownCatalogMetadata) {
      stock.packSize = metadata.packSize;
      stock.packUnit = metadata.packUnit;
      stock.openedRemaining = null;
      stock.remainingEstimated = false;
    }

    return stock;
  }

  stock = {
    ...defaultStock(
      product.name,
      product.defaultLocation
    ),
    ...metadata,
    productId: product.id || null,
    ean: product.ean || '',
    closed: quantity
  };

  data.stock.push(stock);

  return stock;
}
