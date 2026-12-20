import { defaultTranslator } from '../../i18n/index.js';
import { isNormalizedStockEdit } from '../../domain/normalizedStockEdit.js';
import { stockPackageFromForm, stockPackageFormValues } from './stockPackageForm.js';

export function normalizedStockEditForm(stockId, expected, form, t = defaultTranslator.t) {
  if (!expected) throw new Error(t('inventory.validation.changed'));
  const pack = { ...expected, packUnit: expected.packUnit === 'pieces' ? 'Stk' : expected.packUnit };
  const existing = stockPackageFormValues(pack);
  const packEdit = stockPackageFromForm({ ...existing, opened: form.opened, remainingPercent: form.remainingPercent }, pack, t);
  const request = {
    stockId, mode: 'edit', expected,
    changes: {
      name: form.name.trim(), closed: Number(form.closed), opened: Number(form.opened),
      openedRemaining: packEdit.openedRemaining, remainingEstimated: packEdit.remainingEstimated,
      expiry: form.expiry, min: Number(form.min), notes: form.notes
    }
  };
  if (!isNormalizedStockEdit(request)) throw new Error(t('inventory.validation.edit'));
  return request;
}
