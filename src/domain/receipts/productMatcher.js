const normalize = value => typeof value === 'string'
  ? value.trim().replace(/\s+/g, ' ').toLowerCase()
  : '';

function matchResult(products, source) {
  const ids = [...new Set(products.map(product => product.id))];
  if (ids.length === 1) return { productId: ids[0], source };
  return { productId: null, source: ids.length ? 'ambiguous' : 'unmatched' };
}

// The caller must supply only the active household's catalog.
// receiptAliases are explicitly confirmed retailer/description pairs on catalog records.
export function matchReceiptProduct(item, retailer, catalog) {
  if (item?.kind !== 'product') {
    return { productId: null, source: 'not-product' };
  }
  const description = normalize(item.description);
  if (!description) return { productId: null, source: 'unmatched' };

  const products = catalog.filter(product =>
    typeof product?.id === 'string' && product.id.trim()
  );
  const shop = normalize(retailer);
  if (shop) {
    const aliases = products.filter(product =>
      Array.isArray(product.receiptAliases) && product.receiptAliases.some(alias =>
        normalize(alias?.retailer) === shop && normalize(alias?.description) === description
      )
    );
    if (aliases.length) return matchResult(aliases, 'alias');
  }

  return matchResult(products.filter(product => normalize(product.name) === description), 'name');
}
