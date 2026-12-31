const units = new Set(['g', 'ml', 'pieces']);
const id = value => typeof value === 'string' && value.trim() !== '' && value.length <= 1024;
const exact = (object, keys) => object && Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
const amount = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER;
const date = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};
function validMeasure(line, packSize, packUnit) {
  const quantity = line.packageCount * packSize;
  return units.has(packUnit) && positive(packSize) && packSize >= 1e-9 && positive(quantity) &&
    (packUnit !== 'pieces' || Number.isSafeInteger(packSize)) &&
    Number.isSafeInteger(Math.round(line.amountCents / quantity * (packUnit === 'pieces' ? 1 : 1000)));
}
function eligible(line, productId) {
  return id(line?.id) && line.productId === productId && id(line.locationId) &&
    amount(line.amountCents) && Number.isSafeInteger(line.packageCount) && line.packageCount > 0 &&
    !line.invoiceAdjustment && validMeasure(line, line.packSize, line.packUnit);
}
function validPurchase(purchase) {
  if (!id(purchase?.id) || !date(purchase.date) || purchase.currency !== 'EUR' ||
      !amount(purchase.totalCents) || !amount(purchase.couponCents) || !Array.isArray(purchase.lines) ||
      !purchase.lines.length || new Set(purchase.lines.map(line => line.id)).size !== purchase.lines.length) return false;
  const subtotal = purchase.lines.reduce((sum, line) => sum + line.amountCents, 0);
  return purchase.lines.every(line => id(line.id) && (amount(line.amountCents) ||
    (purchase.invoice?.source === 'rewe-delivery' && line.invoiceAdjustment === 'deposit-return' &&
      line.productId === null && Number.isSafeInteger(line.amountCents) && line.amountCents < 0))) &&
    amount(subtotal) && subtotal - purchase.couponCents === purchase.totalCents;
}
export function purchasePackageCandidates(data, voided, productId, today) {
  if (data?.storageVersion !== 2 || !(voided instanceof Set) || !date(today) ||
      !data.products?.some(product => product.id === productId)) return [];
  return (data.purchases ?? []).filter(purchase => validPurchase(purchase) &&
    !voided.has(purchase.id) && purchase.date <= today).flatMap(purchase =>
    purchase.lines.filter(line => eligible(line, productId)).map(line => ({
      key: JSON.stringify([purchase.id, line.id]), purchase, line
    }))).sort((a, b) => b.purchase.date.localeCompare(a.purchase.date) || a.key.localeCompare(b.key));
}
export function isPurchasePackageCorrection(payload) {
  if (!exact(payload, ['productId', 'purchases']) || !id(payload.productId) ||
      !Array.isArray(payload.purchases) || !payload.purchases.length || payload.purchases.length > 100) return false;
  const seen = new Set();
  let count = 0;
  for (const entry of payload.purchases) {
    if (!exact(entry, ['expected', 'changes']) || !validPurchase(entry.expected) ||
        seen.has(entry.expected.id) || !Array.isArray(entry.changes) || !entry.changes.length) return false;
    seen.add(entry.expected.id);
    const lineIds = new Set();
    for (const change of entry.changes) {
      if (!exact(change, ['id', 'packSize', 'packUnit']) || lineIds.has(change.id)) return false;
      const before = entry.expected.lines.find(line => line.id === change.id);
      if (!eligible(before, payload.productId) || !validMeasure(before, change.packSize, change.packUnit) ||
          (before.packSize === change.packSize && before.packUnit === change.packUnit)) return false;
      lineIds.add(change.id);
      if (++count > 100) return false;
    }
  }
  return new TextEncoder().encode(JSON.stringify(payload)).length <= 480000;
}
export function buildPurchasePackageCorrection(productId, rows, selected) {
  const groups = new Map();
  for (const [key, draft] of Object.entries(selected)) {
    const row = rows.find(candidate => candidate.key === key);
    if (!row || !/^\d+(?:[.,]\d+)?$/u.test(String(draft?.packSize ?? '').trim())) return null;
    const entry = groups.get(row.purchase.id) ?? { expected: row.purchase, changes: [] };
    entry.changes.push({ id: row.line.id, packSize: Number(String(draft.packSize).replace(',', '.')), packUnit: draft.packUnit });
    groups.set(row.purchase.id, entry);
  }
  const payload = { productId, purchases: [...groups.values()] };
  return isPurchasePackageCorrection(payload) ? structuredClone(payload) : null;
}
