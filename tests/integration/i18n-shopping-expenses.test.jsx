import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createI18n, createLocaleFormatters } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';
import { ShoppingView } from '../../src/features/shopping/ShoppingView.jsx';
import { SpendingView } from '../../src/features/spending/SpendingView.jsx';
import { ReceiptReview } from '../../src/features/receipts/ReceiptReview.jsx';

const en = {
  shopping: {
    'header.title': 'Shopping list',
    'row.check': 'Check {name}',
    'row.increment': 'Increase {name}',
    'progress.summary': '{done} of {total} done'
  },
  spending: {
    'header.title': 'Expenses',
    'history.label': 'Recorded purchases',
    'history.heading': '{month} purchases ({count})',
    'month.next': 'Next month'
  },
  receipts: {
    'review.heading': 'Review receipt',
    'review.rawText': 'Recognized text',
    'validation.retailerRequired': 'Enter the retailer.'
  }
};
const locale = {
  t: createI18n({ de, en }, { strict: true }).forLocale('en-US').t,
  formats: createLocaleFormatters('en-US')
};

test('shopping localizes accessible controls and progress without changing item IDs or mutations', () => {
  const changeQty = vi.fn();
  const toggleShopping = vi.fn();
  const item = { id: 'item-unique', name: 'User groceries {name}', qty: 2, done: false };
  render(<ShoppingView {...locale} items={[item]} shoppingName="" doneCount={0}
    isEditing={() => false} toggleShopping={toggleShopping} changeQty={changeQty}/>);
  expect(screen.getByRole('heading', { name: 'Shopping list' })).toBeTruthy();
  expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('0 of 1 done');
  expect(screen.getByPlaceholderText('Produkt hinzufügen…')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Increase ' + item.name }));
  fireEvent.click(screen.getByRole('button', { name: 'Check ' + item.name }));
  expect(changeQty).toHaveBeenCalledExactlyOnceWith(item.id, 1);
  expect(toggleShopping).toHaveBeenCalledExactlyOnceWith(item.id);
});

test('expenses use the selected month and display locale while retaining the stored cents, retailer and calendar date', () => {
  const setSpendMonth = vi.fn();
  const purchase = Object.freeze({ id: 'expense-1', date: '2026-01-03', totalCents: 123450, retailerId: 'market-1', description: 'Original receipt {name}' });
  render(<SpendingView {...locale} spendMonth="2026-01" spendTotal={1234.5} saveTotal={0}
    setSpendMonth={setSpendMonth} monthPurchases={[purchase]} purchases={[purchase]}
    last6={[]} maxMonth={0} legendShops={[]} spendByShop={[]} purchaseForm={{}}
    retailers={[{ id: 'market-1', name: 'Original store {name}' }]}/>);
  expect(screen.getByRole('heading', { name: 'January purchases (1)' })).toBeTruthy();
  expect(document.querySelector('.ux07-month b').textContent).toBe('January 2026');
  const table = within(screen.getByRole('table', { name: 'Recorded purchases' }));
  expect(table.getByText('1/3/2026')).toBeTruthy();
  expect(table.getByText('€1,234.50')).toBeTruthy();
  expect(table.getByText('Original store {name}')).toBeTruthy();
  expect(table.getByText(purchase.description)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
  expect(setSpendMonth).toHaveBeenCalledExactlyOnceWith('2026-02');
  expect(purchase.totalCents).toBe(123450);
});

test('receipt review translates chrome but preserves OCR evidence and canonical decimal form input', () => {
  const rawText = 'USER OCR {amount}\n04.01.2026\n3,50';
  render(<ReceiptReview {...locale} receipt={{ items: [], retailer: 'Original OCR Store',
    date: '2026-01-04', totalCents: 350, rawText }} catalog={[]} locations={[]}/>);
  expect(screen.getByRole('heading', { name: 'Review receipt' })).toBeTruthy();
  expect(screen.getByText('Recognized text')).toBeTruthy();
  expect(document.querySelector('pre').textContent).toBe(rawText);
  expect(screen.getByLabelText('Kassenbonsumme (€)').value).toBe('3,50');
  expect(screen.getByLabelText('Datum').value).toBe('2026-01-04');
});

test('receipt validation selects a translated message from the domain error without changing the form', () => {
  const confirm = vi.fn();
  render(<ReceiptReview {...locale} receipt={{ items: [{ description: 'Original label', kind: 'product', amountCents: 350 }],
    date: '2026-01-04', totalCents: 350 }} catalog={[]} locations={[]} onConfirm={confirm}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(screen.getByRole('alert').textContent).toBe('Enter the retailer.');
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Bezeichnung').value).toBe('Original label');
});
