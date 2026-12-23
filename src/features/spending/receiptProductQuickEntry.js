// Treat printed package metadata as a suggestion, not an inventory write.
// Only a single explicit weight/volume at the end of the reviewed name is
// unambiguous. Never infer quantity from the receipt price or product name.
export function receiptPackageSuggestion(description) {
  const text = String(description ?? '').trim();
  const match = /(?:^|\s)(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l)$/iu.exec(text);
  if (!match || /\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l)\b/iu.test(text.slice(0, match.index)) || /(?:\d\s*[x×]\s*|\d\s*[-–]\s*)$/iu.test(text.slice(0, match.index).trim())) return {};
  const quantity = Number(match[1].replace(',', '.'));
  const unit = match[2].toLowerCase();
  const size = quantity * (['kg', 'l'].includes(unit) ? 1000 : 1);
  if (!Number.isFinite(size) || size <= 0 || size > Number.MAX_SAFE_INTEGER) return {};
  return { packSize: String(size), packUnit: ['kg', 'g'].includes(unit) ? 'g' : 'ml' };
}
const comparable = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de');
export function matchingReceiptProducts(line, products) {
  const name = comparable(line.description);
  const ean = String(line.ean ?? '').trim();
  return products.filter(product => (name && comparable(product.name) === name) || (ean && product.ean === ean));
}
