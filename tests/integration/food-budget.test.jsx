import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';
import { FoodBudget } from '../../src/features/spending/FoodBudget.jsx';
import { EMPTY_BUDGET } from '../../src/features/spending/budgetAnalytics.js';

function setup({ locale = 'de', failure = false, confirmed = true } = {}) {
  let stored = null;
  const rpc = vi.fn(async (_name, req) => {
    stored = { revision: req.p_expected_revision + 1, settings: req.p_settings };
    return { data: stored, error: null };
  });
  const eq = vi.fn(() => ({ maybeSingle: async () => ({ data: stored, error: failure ? { code: 'failed' } : null }) }));
  const client = { rpc, from: vi.fn(() => ({ select: () => ({ eq }) })) };
  const t = i18n.forLocale(locale).t;
  const formats = createLocaleFormatters(locale);
  const data = { householdId: 'fictional-a', products: [], stock: [], freezerMeals: [], categories: [], retailers: [] };
  const purchases = [{ id: 'one', date: '2026-03-01', totalCents: 500, lines: [], store: 'Store' }];
  const props = { client, data, purchases, month: '2026-03', confirmed, t, formats };
  const result = render(<FoodBudget {...props}/>);
  return { ...result, client, eq, props };
}

test('loads only scoped settings, saves monthly amount and comparable meal, displays over-budget and filters ledger', async () => {
  const { client, eq } = setup();
  const region = await screen.findByRole('region', { name: 'Haushaltsbudget' });
  expect(eq).toHaveBeenCalledWith('household_id', 'fictional-a');
  expect(within(region).getByText(/noch kein Budget/)).toBeTruthy();
  fireEvent.click(within(region).getByRole('button', { name: 'Budget konfigurieren' }));
  fireEvent.change(within(region).getByLabelText('Monatsbudget (€)'), { target: { value: '4,20' } });
  fireEvent.change(within(region).getByLabelText('Vergleichspreis je gekauftem Essen (€)'), { target: { value: '8' } });
  fireEvent.click(within(region).getByRole('button', { name: 'Speichern', exact: true }));
  await waitFor(() => expect(client.rpc).toHaveBeenCalledWith('save_household_food_budget', {
    p_household_id: 'fictional-a', p_expected_revision: 0,
    p_settings: { ...EMPTY_BUDGET, monthly: { '2026-03': 420 }, mealCents: 800 }
  }));
  expect(await within(region).findByText('Budget überschritten um')).toBeTruthy();
  expect(within(region).getByText(/0,80/)).toBeTruthy();
  fireEvent.click(within(region).getByText('Ausgabenanalyse und Export'));
  fireEvent.change(within(region).getByLabelText('Von'), { target: { value: '2026-03-02' } });
  expect(within(region).getAllByText('Keine Ausgaben im ausgewählten Zeitraum.')).toHaveLength(2);
  fireEvent.change(within(region).getByLabelText('Bis'), { target: { value: '2026-02-01' } });
  expect(within(region).getByRole('alert').textContent).toContain('Bitte einen gültigen Zeitraum wählen.');
});

test('Spanish settings use translated strings, failures and unconfirmed expense status hide totals', async () => {
  const unavailable = setup({ locale: 'es', failure: true });
  expect((await screen.findByRole('alert')).textContent).toContain('No se pueden cargar los datos del presupuesto.');
  expect(screen.queryByText('Gastado este mes')).toBeNull();
  unavailable.unmount();
  setup({ confirmed: false });
  expect(screen.getByRole('status').textContent).toContain('Bestätigte Haushalts- und Ausgabendaten werden geladen');
  expect(screen.queryByRole('button', { name: 'Budget konfigurieren' })).toBeNull();
});
