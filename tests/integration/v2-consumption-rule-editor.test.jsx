import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NormalizedConsumptionRuleForm } from '../../src/features/inventory/NormalizedConsumptionRuleForm.jsx';
import { ConsumptionRuleSummary } from '../../src/features/inventory/ConsumptionRuleEditor.jsx';
import { InventoryLocale } from '../../src/features/inventory/inventoryLocale.js';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';
import { consumptionCalendarDate } from '../../src/domain/inventory/consumptionRules.js';

const locale = { ...i18n.forLocale('es'), formats: createLocaleFormatters('es') };
const today = consumptionCalendarDate();
const product = { id: 'stock-fixture', name: 'Lata de prueba', unit: 'Packungen', stockUnit: 'packages', closed: 30, opened: 0 };
const rule = { revision: 'r1', stockUnit: 'packages', startDate: today, quantity: 1, interval: 1, intervalUnit: 'day',
  minimumStock: 7, enabled: true, notificationsEnabled: true, processedOccurrences: 0 };
const props = () => ({
  available: true, client: { rpc: vi.fn() }, householdId: 'fictional-household',
  snapshot: { confirmed: true, retry: vi.fn(), rules: new Map([[product.id, rule]]) }
});
const wrap = child => <InventoryLocale.Provider value={locale}>{child}</InventoryLocale.Provider>;
const quantityKey = locale.t('inventory.consumption.quantity', { unit: product.unit });
const saveName = locale.t('inventory.consumption.ruleSave');
afterEach(cleanup);

test('compares the stored unit identifier and displays the human label in v2', () => {
  render(wrap(<ConsumptionRuleSummary product={product} rule={rule}/>));
  fireEvent.click(screen.getByRole('button', { name: locale.t('inventory.consumption.named', { name: product.name }) }));
  expect(screen.queryByText(locale.t('inventory.consumption.forecastUnitChanged'))).toBeNull();
  expect(screen.getByText('Umbral de reposición: 7 Packungen')).toBeTruthy();
  expect(screen.getByLabelText(locale.t('inventory.consumption.forecastLabel'))).toBeTruthy();
});

test('saves the rule separately using the canonical unit and observed revision', async () => {
  const connection = props();
  connection.client.rpc.mockResolvedValue({ data: {
    household_id: connection.householdId, stock_id: product.id, revision: 'r2', start_date: today, quantity: 2,
    interval_count: 1, interval_unit: 'day', minimum_stock: 7, stock_unit: 'packages', enabled: true,
    notifications_enabled: true, processed_occurrences: 0
  }, error: null });
  render(wrap(<NormalizedConsumptionRuleForm product={product} connection={connection}/>));
  fireEvent.change(screen.getByLabelText(quantityKey), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: saveName }));
  expect(connection.client.rpc).toHaveBeenCalledExactlyOnceWith('save_inventory_consumption_rule_checked',
    { p_household_id: connection.householdId, p_stock_id: product.id, p_expected_unit: 'packages', p_expected_revision: 'r1',
      p_rule: { startDate: today, quantity: 2, interval: 1, intervalUnit: 'day', minimumStock: 7, enabled: true, notificationsEnabled: true } });
  await waitFor(() => expect(connection.snapshot.retry).toHaveBeenCalledOnce());
  expect(screen.getByText(locale.t('inventory.consumption.ruleSaved'))).toBeTruthy();
});

test('keeps the original rule revision when another session changes it', () => {
  const connection = props();
  const ui = render(wrap(<NormalizedConsumptionRuleForm product={product} connection={connection}/>));
  fireEvent.change(screen.getByLabelText(quantityKey), { target: { value: '2' } });
  const updated = { ...connection, snapshot: { ...connection.snapshot, rules: new Map([[product.id, { ...rule, revision: 'r2', quantity: 5 }]]) } };
  ui.rerender(wrap(<NormalizedConsumptionRuleForm product={product} connection={updated}/>));
  expect(screen.getByRole('alert').textContent).toBe(locale.t('inventory.consumption.conflict'));
  expect(screen.getByRole('button', { name: saveName }).disabled).toBe(true);
  expect(screen.getByLabelText(quantityKey).value).toBe('2');
  expect(connection.client.rpc).not.toHaveBeenCalled();
});

test('requires entering fresh amounts for a genuinely different unit', () => {
  const connection = props();
  connection.snapshot.rules.set(product.id, { ...rule, stockUnit: 'cans' });
  render(wrap(<NormalizedConsumptionRuleForm product={product} connection={connection}/>));
  const form = screen.getByRole('form');
  expect(within(form).getByLabelText(quantityKey).value).toBe('');
  expect(within(form).getByText(locale.t('inventory.consumption.unitChanged'))).toBeTruthy();
  expect(connection.client.rpc).not.toHaveBeenCalled();
});
