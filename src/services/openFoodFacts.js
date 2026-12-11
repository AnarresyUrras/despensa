/* Open Food Facts: Produktdaten zu einem Barcode */
export async function lookupEan(ean) {
  try {
    const r = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(ean)}.json` +
      '?fields=product_name,product_name_de,brands,product_quantity,product_quantity_unit'
    );
    const j = await r.json();
    if (j.status !== 1 || !j.product) return null;
    const p = j.product;
    const base = (p.product_name_de || p.product_name || '').trim();
    const unit = p.product_quantity_unit;
    return {
      name: base, // generischer Name ohne Marke
      size: Number(p.product_quantity) || '',
      unit: unit === 'g' || unit === 'ml' ? unit : 'Stk'
    };
  } catch {
    return null;
  }
}
