import { collectLegacyRecordIds, deriveMigrationId } from './migrationIdentity.js';
import { normalizePackageMetadata } from './stockPackageRules.js';
import { planStorageLocationMigration } from './storageLocations.js';

const stockUnits = new Map([
  ['Packungen', 'packages'], ['paquetes', 'packages'],
  ['Dosen', 'cans'], ['latas', 'cans'],
  ['Gläser', 'jars'], ['tarros', 'jars'],
  ['Beutel', 'bags'], ['bolsas', 'bags'],
  ['Stück', 'pieces'], ['unidades', 'pieces'],
  ['Kartons', 'cartons'], ['cajas', 'cartons']
]);

const isAbsent = value => value === null || value === undefined || value === '';
const hasIdentity = value => !isAbsent(value);

function productDescriptor(record, kind, unresolved) {
  if (typeof record.name !== 'string' || !record.name.trim() ||
      (!isAbsent(record.ean) && typeof record.ean !== 'string')) {
    throw new TypeError('Invalid legacy product identity');
  }

  const explicitlyUnknown = kind === 'catalog' && record.packSizeKnown === false;
  const rawSize = explicitlyUnknown ? null : record.packSize;
  const rawUnit = explicitlyUnknown ? null : kind === 'catalog' ? record.unit : record.packUnit;
  const packageMetadata = normalizePackageMetadata({ packSize: rawSize, packUnit: rawUnit });
  // An absent size and unit are valid unknown metadata. Partially populated
  // or invalid values require review; they must never be treated as compatible.
  const invalidPackage = packageMetadata.packSize === null && (!isAbsent(rawSize) || !isAbsent(rawUnit)) &&
    !(kind === 'catalog' && isAbsent(rawSize));
  const stockUnit = kind === 'stock' ? stockUnits.get(record.unit) ?? null : null;
  if (invalidPackage) unresolved.push({
    kind, id: record.id, field: 'packSize', reason: 'invalid-package-metadata'
  });
  if (kind === 'stock' && stockUnit === null) unresolved.push({
    kind, id: record.id, field: 'stockUnit', reason: 'unknown-stock-unit'
  });

  return {
    name: record.name,
    ean: record.ean ?? '',
    packSize: packageMetadata.packSize,
    packUnit: packageMetadata.packUnit === 'Stk' ? 'pieces' : packageMetadata.packUnit,
    stockUnit,
    invalidPackage
  };
}

function compatible(a, b) {
  return !a.invalidPackage && !b.invalidPackage &&
    a.name === b.name && a.ean === b.ean &&
    a.packSize === b.packSize && a.packUnit === b.packUnit;
}

function indexByBarcode(records) {
  const index = new Map();
  for (const record of records) {
    if (!record.ean.trim()) continue;
    if (!index.has(record.ean)) index.set(record.ean, []);
    index.get(record.ean).push(record);
  }
  return index;
}

function makeProduct(id, descriptor, defaultLocationId) {
  return {
    id,
    name: descriptor.name,
    ean: descriptor.ean,
    categoryId: null,
    defaultLocationId,
    packSize: descriptor.packSize,
    packUnit: descriptor.packUnit,
    stockUnit: descriptor.stockUnit
  };
}

// Only the original 22 seed identities are approved for retirement.
const originalSeedIds = new Set(Array.from({ length: 22 }, (_, i) => 'seed-' + (i + 1)));

function planCatalogueRetirement(snapshot, catalogReferenceIds, unresolved) {
  const ids = new Set(snapshot.catalog.map(record => record.id));
  const audited = catalogReferenceIds !== undefined;
  if (audited && (!Array.isArray(catalogReferenceIds) ||
      new Set(catalogReferenceIds).size !== catalogReferenceIds.length ||
      catalogReferenceIds.some(id => !ids.has(id)))) {
    throw new TypeError('Invalid catalogue reference audit');
  }
  const references = new Set(catalogReferenceIds);
  // Inspect keys as well as scalar string values, including unknown nested
  // fields. The SQL audit supplements this with unprojected rows and receipts.
  function visit(value) {
    if (typeof value === 'string') {
      if (ids.has(value)) references.add(value);
    } else if (value !== null && typeof value === 'object') {
      for (const [key, nested] of Object.entries(value)) {
        if (ids.has(key)) references.add(key);
        visit(nested);
      }
    }
  }
  for (const [key, records] of Object.entries(snapshot)) {
    if (key !== 'catalog') visit(records);
  }
  for (const record of snapshot.catalog) {
    for (const [key, value] of Object.entries(record)) {
      if (key === 'id') continue;
      if (ids.has(key)) references.add(key);
      visit(value);
    }
  }

  const discardedCatalogIds = [];
  const retained = snapshot.catalog.filter(record => {
    if (!originalSeedIds.has(record.id)) return true;
    const reason = references.has(record.id) ? 'referenced-seed-catalog'
      : !isAbsent(record.ean) ? 'seed-catalog-has-barcode'
        : !audited ? 'seed-catalog-audit-required' : null;
    if (reason) {
      unresolved.push({ kind: 'catalog', id: record.id, field: 'productId', reason });
      return true;
    }
    discardedCatalogIds.push(record.id);
    return false;
  });
  return { retained, discardedCatalogIds };
}

// A read-only mapping, not a persistence migration. In particular, legacy
// stock quantities, price history, recipe references and outbox records must
// stay intact until the coordinated server migration has been verified.
export async function planProductNormalization(snapshot, { catalogReferenceIds } = {}) {
  const legacyIds = collectLegacyRecordIds(snapshot);
  const unresolved = [];
  const { retained, discardedCatalogIds } = planCatalogueRetirement(snapshot, catalogReferenceIds, unresolved);
  const locations = await planStorageLocationMigration({ ...snapshot, catalog: retained });
  unresolved.push(...locations.unresolved);
  const stockLocations = new Map(locations.stockBindings.map(x => [x.id, x.locationId]));
  const catalogLocations = new Map(locations.catalogBindings.map(x => [x.id, x.defaultLocationId]));
  const reservedIds = new Set([
    ...legacyIds,
    ...locations.locations.map(x => x.id)
  ]);
  const catalog = retained.map(record => ({
    ...record, ...productDescriptor(record, 'catalog', unresolved)
  }));
  const stock = snapshot.stock.map(record => ({
    ...record, ...productDescriptor(record, 'stock', unresolved)
  }));
  const catalogById = new Map(catalog.map(x => [x.id, x]));
  const catalogByBarcode = indexByBarcode(catalog);
  const stockByBarcode = indexByBarcode(stock);
  const catalogProducts = new Map();
  const proposedLinks = new Map();

  async function createProductId(kind, id) {
    const productId = await deriveMigrationId('product', kind, id);
    if (reservedIds.has(productId)) throw new TypeError('Migrated product ID collision');
    reservedIds.add(productId);
    return productId;
  }

  function report(record, reason, candidates = []) {
    unresolved.push({
      kind: 'stock', id: record.id, field: 'productId', reason,
      legacyProductId: record.productId ?? null,
      candidateIds: candidates.map(x => x.id)
    });
  }

  for (const record of catalog) {
    const id = await createProductId('catalog', record.id);
    catalogProducts.set(record.id, makeProduct(id, record, catalogLocations.get(record.id) ?? null));
  }

  for (const record of stock) {
    const explicit = hasIdentity(record.productId);
    const candidates = explicit
      ? [catalogById.get(record.productId)].filter(Boolean)
      : catalogByBarcode.get(record.ean) ?? [];
    if (!candidates.length) {
      if (explicit) report(record, 'unknown-catalog-product');
      continue;
    }
    if (candidates.length > 1) {
      report(record, 'ambiguous-barcode', candidates);
      continue;
    }
    const candidate = candidates[0];
    if (!compatible(record, candidate) || (!explicit && record.packSize === null)) {
      report(record, 'conflicting-catalog-product', candidates);
      continue;
    }
    if (record.stockUnit === null) continue;
    if (!proposedLinks.has(candidate.id)) proposedLinks.set(candidate.id, []);
    proposedLinks.get(candidate.id).push(record);
  }

  const stockProducts = new Map();
  for (const [catalogId, records] of proposedLinks) {
    const units = new Set(records.map(x => x.stockUnit));
    if (units.size !== 1) {
      for (const record of records) report(record, 'conflicting-stock-unit', [catalogById.get(catalogId)]);
      continue;
    }
    const product = catalogProducts.get(catalogId);
    product.stockUnit = records[0].stockUnit;
    for (const record of records) stockProducts.set(record.id, product);
  }

  const independentProducts = [];
  // The lexical minimum legacy ID anchors groups, independent of fetch order.
  const remaining = stock.filter(x => !stockProducts.has(x.id))
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const record of remaining) {
    if (stockProducts.has(record.id)) continue;
    let group = [record];
    if (!hasIdentity(record.productId) && record.ean.trim() && !catalogByBarcode.has(record.ean)) {
      const sameBarcode = stockByBarcode.get(record.ean) ?? [];
      if (sameBarcode.length > 1) {
        const mergeable = record.packSize !== null && record.stockUnit !== null &&
          sameBarcode.every(other => !hasIdentity(other.productId) &&
            compatible(record, other) && other.stockUnit === record.stockUnit);
        if (mergeable) group = sameBarcode;
        else report(record, 'conflicting-stock-barcode', sameBarcode);
      }
    }
    const id = await createProductId('stock', record.id);
    // Current physical storage is not an explicit product default. Future
    // acquisitions can suggest the unique actual location if no rule applies.
    const product = makeProduct(id, record, null);
    independentProducts.push(product);
    for (const row of group) stockProducts.set(row.id, product);
  }

  const products = [...catalogProducts.values(), ...independentProducts];
  // Inspect the final proposed product identities, not merely stock lookup
  // candidates. A barcode shared by different identities is still ambiguous
  // when there are no stock records or when metadata conflicts prevented a join.
  const proposedByBarcode = new Map();
  for (const product of products) {
    const barcode = product.ean.trim();
    if (!barcode) continue;
    if (!proposedByBarcode.has(barcode)) proposedByBarcode.set(barcode, []);
    proposedByBarcode.get(barcode).push(product);
  }
  for (const group of proposedByBarcode.values()) {
    if (group.length < 2) continue;
    for (const product of group) {
      unresolved.push({ kind: 'product', id: product.id, field: 'ean', reason: 'duplicate-product-barcode' });
    }
  }

  return {
    locations: locations.locations,
    locationMappings: locations.locationMappings,
    furnitureBindings: locations.furnitureBindings,
    products,
    stockBindings: snapshot.stock.map(record => ({
      id: record.id,
      productId: stockProducts.get(record.id).id,
      locationId: stockLocations.get(record.id) ?? null
    })),
    discardedCatalogIds,
    catalogBindings: retained.map(record => ({
      id: record.id,
      productId: catalogProducts.get(record.id).id
    })),
    unresolved
  };
}
