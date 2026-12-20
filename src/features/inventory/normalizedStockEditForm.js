import { isNormalizedStockEdit } from '../../domain/normalizedStockEdit.js';
import { stockPackageFromForm, stockPackageFormValues } from './stockPackageForm.js';

export function normalizedStockEditForm(stockId, expected, form) {
  if (!expected) throw new Error('Bestand wurde geändert. Bitte Bearbeitung neu öffnen.');
  const pack = { ...expected, packUnit: expected.packUnit === 'pieces' ? 'Stk' : expected.packUnit };
  const existing = stockPackageFormValues(pack);
  const packEdit = stockPackageFromForm({ ...existing, opened: form.opened, remainingPercent: form.remainingPercent }, pack);
  const request = {
    stockId, mode: 'edit', expected,
    changes: {
      name: form.name.trim(), closed: Number(form.closed), opened: Number(form.opened),
      openedRemaining: packEdit.openedRemaining, remainingEstimated: packEdit.remainingEstimated,
      expiry: form.expiry, min: Number(form.min), notes: form.notes
    }
  };
  if (!isNormalizedStockEdit(request)) throw new Error('Bitte Menge, Mindestbestand und Notizen prüfen.');
  return request;
}
