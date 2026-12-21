import { InvalidLegacyLocationError } from '../../domain/legacyLocationSelection.js';

export function receiptValidationMessage(error, t, fallback) {
  if (error instanceof InvalidLegacyLocationError) return t('catalog.validation.location');
  if (typeof error?.receiptValidationCode === 'string') {
    return t('receipts.validation.' + error.receiptValidationCode);
  }
  return error?.message || fallback;
}
