export function receiptValidationError(code, message) {
  return Object.assign(new RangeError(message), { receiptValidationCode: code });
}
