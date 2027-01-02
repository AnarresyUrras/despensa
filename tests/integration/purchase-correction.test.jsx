import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { purchaseCorrectionStock } from '../../src/features/spending/PurchaseCorrectionForm.jsx';
import { SpendingView } from '../../src/features/spending/SpendingView.jsx';
import { createInventoryOutboxDraft, createOutboxScope } from '../../src/services/outbox/operationContract.js';

const householdId = '00000000-0000-4000-8000-000000000001';
const stock = { id: 'stock-fixture', productId: 'product-fixture', locationId: 'loc-00000000-0000-4000-8000-000000000004',
  closed: 5, opened: 1, openedRemaining: 25, min: 2 };
const differentPlacement = { ...stock, id: 'stock-other', locationId: 'loc-00000000-0000-4000-8000-000000000005' };
const purchase = { id: 'purchase-fixture', date: '2026-03-16', store: 'Andere', description: 'Beans receipt',
  totalCents: 500, lines: [{ id: 'line', productId: stock.productId, locationId: stock.locationId }] };
const normalizedData = { storageVersion: 2, householdId, purchases: [purchase], stock: [stock, differentPlacement],
  products: [{ id: stock.productId, name: 'Beans' }],
  locations: [{ id: stock.locationId, type: 'custom', customName: 'Pantry' },
    { id: differentPlacement.locationId, type: 'custom', customName: 'Not linked' }] };

function setup(onVoidExpense, voidedExpenses) {
  return render(<SpendingView spendMonth="2026-03" spendTotal={5} saveTotal={0} monthPurchases={[purchase]}
    purchases={[purchase]} last6={[]} maxMonth={5} legendShops={[]} spendByShop={[]} purchaseForm={{}}
    normalizedData={normalizedData} onVoidExpense={onVoidExpense} voidedExpenses={voidedExpenses}/>);
}

test('recounts only the exact placement and passes the original receipt and stock snapshots', async () => {
  const submit = vi.fn(async () => true);
  setup(submit);
  fireEvent.click(screen.getByRole('button', { name: 'Fehlerhaften Einkauf stornieren' }));
  const editor = within(screen.getByRole('form'));
  expect(editor.getAllByRole('spinbutton')).toHaveLength(1);
  fireEvent.change(editor.getByRole('spinbutton', { name: /Beans.*Pantry.*5/u }), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Analyse', exact: true }));
  expect(editor.getByRole('spinbutton').value).toBe('3');
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Einkäufe', exact: true }));
  fireEvent.click(editor.getByRole('button', { name: 'Ausgabe stornieren und Bestand korrigieren' }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith({ id: purchase.id, expected: purchase,
    stockAdjustments: [{ expected: stock, closed: 3 }] }));
  await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
});

test('a financial-only correction ignores any entered stock count and reports rejected operations', async () => {
  const submit = vi.fn(async () => false);
  setup(submit);
  fireEvent.click(screen.getByRole('button', { name: 'Fehlerhaften Einkauf stornieren' }));
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Nur Ausgabe stornieren' }));
  await screen.findByRole('alert');
  expect(submit).toHaveBeenCalledWith({ id: purchase.id, expected: purchase, stockAdjustments: [] });
  expect(screen.getByRole('spinbutton').value).toBe('3');
});

test('a previously voided purchase remains visible but cannot be corrected again', () => {
  setup(vi.fn(), new Set([purchase.id]));
  expect(screen.getByRole('status').textContent).toBe('Storniert');
  expect(screen.queryByRole('button', { name: 'Fehlerhaften Einkauf stornieren' })).toBeNull();
});

test('ambiguous placements are not offered and unrelated or duplicate snapshots are rejected', () => {
  expect(purchaseCorrectionStock({ ...normalizedData, stock: [stock, { ...stock, id: 'duplicate-placement' }] }, purchase)).toEqual([]);
  const scope = createOutboxScope('http://localhost:54321', '00000000-0000-4000-8000-000000000002', householdId);
  const draft = stockAdjustments => createInventoryOutboxDraft(scope, {
    confirmed: false, workflow: 'void_normalized_expense',
    request: { p_household_id: householdId, p_operation_id: '00000000-0000-4000-8000-000000000003',
      p_payload: { id: purchase.id, expected: purchase, stockAdjustments } }
  });
  expect(draft([{ expected: stock, closed: 3 }]).payload.request.p_payload.stockAdjustments).toHaveLength(1);
  expect(() => draft([{ expected: differentPlacement, closed: 3 }])).toThrow('Invalid or unrelated stock recount');
  expect(() => draft([{ expected: stock, closed: 3 }, { expected: stock, closed: 2 }])).toThrow('Invalid or unrelated stock recount');
});
