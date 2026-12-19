// Legacy expense-only records have no item-level purchase evidence.
export function convertLegacyExpense(record, currency) {
  if (!record || typeof record.id !== 'string' || !record.id.trim() ||
      typeof record.name !== 'string' || typeof record.shop !== 'string' ||
      typeof record.date !== 'string' || !record.date.trim() ||
      record.qty !== 1 || record.usual !== 0 || record.saving !== 0 ||
      typeof currency !== 'string' || !/^[A-Z]{3}$/u.test(currency) ||
      typeof record.price !== 'number' || !Number.isFinite(record.price) ||
      record.price < 0) {
    throw new TypeError('Unsupported legacy expense');
  }
  const hasReceipt = Object.hasOwn(record, 'receiptFingerprint');
  if (hasReceipt && (typeof record.receiptFingerprint !== 'string' || !record.receiptFingerprint.trim())) {
    throw new TypeError('Invalid historical receipt identifier');
  }
  const decimal = String(record.price);
  if (!/^\d+(?:\.\d{1,2})?$/u.test(decimal)) {
    throw new TypeError('Invalid monetary precision');
  }
  const [whole, fraction = ''] = decimal.split('.');
  const totalCents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(totalCents)) throw new RangeError('Expense exceeds safe integer range');
  return {
    id: record.id, date: record.date, store: record.shop,
    description: record.name, currency, totalCents, lines: [],
    ...(hasReceipt ? { receiptFingerprint: record.receiptFingerprint } : {})
  };
}
