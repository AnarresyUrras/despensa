import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ReceiptReview } from '../../src/features/receipts/ReceiptReview.jsx';

afterEach(cleanup);
const categories = [{ id: 'shelf', name: 'Cans shelf' }];
const purchaseData = {
  categories, stock: [{ id: 'beans', name: 'Beans', location: 'Cans shelf', unit: 'Dosen', closed: 1, opened: 0, packSize: 400, packUnit: 'g' }],
  shopping: [{ id: 'list', name: 'Beans', qty: 2000, unit: 'g', done: false }], freezerLog: []
};
const receipt = { retailer: 'REWE', date: '2026-12-17', totalCents: 500, rawText: '', items: [
  { kind: 'product', description: 'Beans', quantity: 2, unit: 'Stk', amountCents: 300 },
  { kind: 'product', description: 'Rice', quantity: 1, unit: 'Stk', amountCents: 250 },
  { kind: 'discount', description: 'Discount', quantity: null, amountCents: -50 }
] };

test('reviews a shopping match and unlisted product, with explicit destination, quantity and placement', () => {
  const onConfirm = vi.fn();
  render(<ReceiptReview receipt={receipt} catalog={[]} locations={categories} purchaseData={purchaseData} onConfirm={onConfirm}/>);
  const beans = within(screen.getByRole('group', { name: 'Position 1' }));
  const rice = within(screen.getByRole('group', { name: 'Position 2' }));
  const button = screen.getByRole('button', { name: 'Einkauf bestätigen' });
  expect(beans.getByLabelText('Einkaufsliste').value).toBe('list');
  expect(beans.getByLabelText('Produkt im Vorrat').value).toBe('beans');
  fireEvent.click(button);
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.change(beans.getByLabelText('Erfassen als'), { target: { value: 'stock' } });
  fireEvent.change(beans.getByLabelText('Gekaufte Bestandseinheiten (Dosen)'), { target: { value: '2' } });
  expect(beans.getByText('Noch benötigt: 1200 g')).toBeTruthy();
  fireEvent.change(rice.getByLabelText('Erfassen als'), { target: { value: 'stock' } });
  fireEvent.change(rice.getByLabelText('Lagerort'), { target: { value: 'shelf' } });
  fireEvent.change(rice.getByLabelText('Gekaufte Bestandseinheiten (Packungen)'), { target: { value: '1' } });
  fireEvent.click(button);
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm.mock.calls[0][0].items).toMatchObject([
    { target: { stockId: 'beans' }, shopping: { id: 'list' }, packages: 2 },
    { target: { stockId: null, name: 'Rice', locationId: 'shelf' }, shopping: null, packages: 1 },
    { destination: 'expense', amountCents: -50 }
  ]);
});
