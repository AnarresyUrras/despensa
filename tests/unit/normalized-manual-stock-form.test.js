import { expect, test } from 'vitest';
import { normalizedManualStockForm } from '../../src/features/inventory/normalizedManualStockForm.js';
import { STOCK_FREEZER_OPTION } from '../../src/domain/stockFreezerPlacement.js';

const locationId = 'loc-10000000-0000-4000-8000-000000000001';
const data = { locations: [{ id: locationId }], freezerLayouts: [
  { id: 'freezer-layout:a', compartments: [{ id: 'freezer-box:a' }] }
] };
const form = { name: '  Erbsen ', ean: '', locationId, unit: 'Beutel', packSize: '400', packUnit: 'g',
  opened: '1', closed: '2', remainingPercent: '30', min: '1' };

test('manual v2 form uses canonical units, ID and opened amount', () => {
  expect(normalizedManualStockForm(form, data)).toMatchObject({
    name: 'Erbsen', locationId, stockUnit: 'bags', packUnit: 'g', openedRemaining: 120, remainingEstimated: true
  });
});

test('manual v2 form sends both TK identifiers and refuses stale destinations', () => {
  expect(normalizedManualStockForm({ ...form, locationId: STOCK_FREEZER_OPTION, freezerBoxId: 'freezer-box:a' }, data))
    .toMatchObject({ locationId: null, freezerLayoutId: 'freezer-layout:a', freezerBoxId: 'freezer-box:a' });
  expect(() => normalizedManualStockForm({ ...form, locationId: STOCK_FREEZER_OPTION, freezerBoxId: 'freezer-box:gone' }, data))
    .toThrow('Box');
  expect(() => normalizedManualStockForm({ ...form, locationId: 'stale-location' }, data)).toThrow('Lagerort');
  expect(() => normalizedManualStockForm({ ...form, closed: '1.5' }, data)).toThrow('Menge');
});
