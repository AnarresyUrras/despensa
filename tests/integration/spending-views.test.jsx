import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SpendingView } from '../../src/features/spending/SpendingView.jsx';
import { i18n, createLocaleFormatters } from '../../src/i18n/index.js';
import { renderApp, state, goTab, isoDay } from '../helpers.jsx';
import { localePreferenceKey } from '../../src/i18n/localePreference.js';

const purchase = { id: 'expense-a', name: 'Fictional purchase A', date: isoDay(0), shop: 'Rewe', price: 15, qty: 2, saving: 1 };
const second = { ...purchase, id: 'expense-b', name: 'Fictional purchase B', shop: 'Lidl', price: 10, qty: 1 };
const button = name => screen.getByRole('button', { name, exact: true });

test.each([['de','Einkäufe','Analyse'],['es','Compras','Análisis'],['en','Purchases','Analysis']])(
  'in %s purchases are default, analysis has all statistics, and switches retain filter and entry draft without writes',
  (locale, purchasesLabel, analysisLabel) => {
    const { t } = i18n.forLocale(locale);
    localStorage.setItem(localePreferenceKey(null), locale);
    renderApp({ purchases: [purchase, second] }, t('shell.nav.spending'));
    const before = state();
    expect(button(purchasesLabel).getAttribute('aria-pressed')).toBe('true');
    const history = () => within(screen.getByRole('table', { name: t('spending.history.label') }));
    const filter = () => within(screen.getByRole('region', { name: purchasesLabel, exact: true })).getByRole('combobox', { name: t('spending.history.market'), exact: true });
    expect(history().getByText(second.name)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: t('spending.trend.heading') })).toBeNull();
    fireEvent.change(filter(), { target: { value: 'Lidl' } });
    expect(history().queryByText(purchase.name)).toBeNull();
    fireEvent.click(button(t('spending.form.heading')));
    const amount = screen.getByLabelText(t('spending.field.amount'));
    fireEvent.change(amount, { target: { value: '12.34' } });
    fireEvent.click(button(analysisLabel));
    expect(button(analysisLabel).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('table', { name: t('spending.history.label') })).toBeNull();
    expect(screen.getByRole('heading', { name: t('spending.trend.heading') })).toBeTruthy();
    expect(screen.getByRole('heading', { name: t('spending.distribution.heading') })).toBeTruthy();
    expect(screen.getByLabelText(t('spending.field.amount')).value).toBe('12.34');
    expect(button(t('spending.header.scan')).disabled).toBe(false);
    fireEvent.click(button(purchasesLabel));
    expect(filter().value).toBe('Lidl');
    expect(screen.getByLabelText(t('spending.field.amount')).value).toBe('12.34');
    fireEvent.click(button(t('spending.month.previous')));
    fireEvent.click(button(analysisLabel));
    fireEvent.click(button(purchasesLabel));
    expect(screen.getByText(t('spending.history.empty'))).toBeTruthy();
    expect(state()).toEqual(before);
    goTab(t('shell.nav.stock'));
    goTab(t('shell.nav.spending'));
    expect(button(purchasesLabel).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByLabelText(t('spending.field.amount')).value).toBe('12.34');
  }
);

test('V2 entry actions stay reachable in analysis and no confirmed snapshot means no fake zero summary', () => {
  const onScanReceipt = vi.fn(), onNormalizedPurchase = vi.fn();
  const data = { storageVersion: 2, householdId: 'fixture-house', purchases: [], stock: [], products: [],
    locations: [], retailers: [], categories: [], freezerMeals: [] };
  render(<SpendingView normalizedData={data} confirmedSpendingData={null} expensesConfirmed={false}
    spendMonth="2027-01" spendTotal={0} saveTotal={0} monthPurchases={[]} purchases={[]} last6={[]} maxMonth={1}
    legendShops={[]} spendByShop={[]} purchaseForm={{}} voidedExpenses={new Set()}
    {...{onScanReceipt,onNormalizedPurchase}} t={i18n.forLocale('de').t} formats={createLocaleFormatters('de')}/>);
  expect(document.querySelector('.ux07-purchase-overview')).toBeNull();
  expect(screen.queryByRole('table', { name: 'Erfasste Einkäufe' })).toBeNull();
  fireEvent.click(button('Analyse'));
  fireEvent.click(button('Kassenbon scannen'));
  expect(onScanReceipt).toHaveBeenCalledOnce();
  fireEvent.click(button('Einkauf erfassen'));
  expect(button('Einkäufe').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Einkauf speichern' })).toBeTruthy();
  expect(onNormalizedPurchase).not.toHaveBeenCalled();
});
