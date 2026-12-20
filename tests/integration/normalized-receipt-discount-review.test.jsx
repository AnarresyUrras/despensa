import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createNormalizedReceiptDraft } from '../../src/domain/receipts/normalizedReceiptDraft.js';
import { NormalizedPurchaseForm } from '../../src/features/spending/NormalizedPurchaseForm.jsx';

afterEach(cleanup);

function renderReview() {
  let index = 0;
  const draft = createNormalizedReceiptDraft({
    retailer: 'REWE', date: '2026-12-19', totalCents: 470,
    items: [
      { kind: 'product', description: 'Beans', amountCents: 240 },
      { kind: 'discount', description: 'App-Rabatt', amountCents: -60 },
      { kind: 'product', description: 'Rice', amountCents: 340 },
      { kind: 'discount', description: 'Gesamtgutschein', amountCents: -50 }
    ]
  }, () => `row-${++index}`);
  const data = {
    retailers: [{ id: 'rewe', name: 'REWE', aliases: [] }],
    locations: [{ id: 'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', type: 'custom', customName: 'Shelf' }],
    products: [{ id: 'beans', name: 'Beans', defaultLocationId: 'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', packSize: 400, packUnit: 'g' }]
  };
  const submit = vi.fn();
  render(<NormalizedPurchaseForm initialDraft={draft} data={data} onSubmit={submit}/>);
  const [beans, rice] = screen.getAllByLabelText('Zuordnung');
  fireEvent.change(beans, { target: { value: 'existing' } });
  fireEvent.change(rice, { target: { value: 'expense' } });
  fireEvent.change(screen.getByLabelText('Produkt'), { target: { value: 'beans' } });
  fireEvent.change(screen.getByLabelText('Anzahl'), { target: { value: '1' } });
  const button = screen.getByRole('button', { name: 'Einkauf speichern' });
  return { submit, button };
}

test('requires a decision and applies a reviewed line discount without changing the basket coupon', async () => {
  const { submit, button } = renderReview();
  fireEvent.click(button);
  expect(submit).not.toHaveBeenCalled();
  const discount = screen.getByRole('combobox', { name: /App-Rabatt/ });
  fireEvent.change(discount, { target: { value: 'coupon' } });
  fireEvent.change(discount, { target: { value: '' } });
  fireEvent.click(button);
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(discount, { target: { value: 'line:row-1' } });
  fireEvent.click(button);
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  expect(submit.mock.calls[0][0]).toMatchObject({
    totalCents: 470, couponCents: 50,
    lines: [{ amountCents: 180, onOffer: true }, { amountCents: 340, onOffer: null }]
  });
});

test('accepts a confirmed basket discount but blocks a mismatched receipt total', async () => {
  const { submit, button } = renderReview();
  fireEvent.change(screen.getByRole('combobox', { name: /App-Rabatt/ }), { target: { value: 'coupon' } });
  const total = screen.getByLabelText('Gesamtbetrag laut Kassenbon (€)');
  fireEvent.change(total, { target: { value: '4.71' } });
  fireEvent.click(button);
  expect((await screen.findByRole('alert')).textContent).toContain('Kassenbon-Gesamtbetrag');
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(total, { target: { value: '4.70' } });
  fireEvent.click(button);
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  expect(submit.mock.calls[0][0]).toMatchObject({
    totalCents: 470, couponCents: 110,
    lines: [{ amountCents: 240, onOffer: null }, { amountCents: 340 }]
  });
});

test('rejects an oversized discount and clears a removed position from the selection', async () => {
  const { submit, button } = renderReview();
  const discount = screen.getByRole('combobox', { name: /App-Rabatt/ });
  fireEvent.change(discount, { target: { value: 'line:row-1' } });
  fireEvent.change(screen.getAllByLabelText('Betrag (€)')[0], { target: { value: '0.59' } });
  fireEvent.click(button);
  expect((await screen.findByRole('alert')).textContent).toContain('übersteigt');
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole('button', { name: 'Position entfernen' })[0]);
  expect(discount.value).toBe('');
  fireEvent.click(button);
  expect(submit).not.toHaveBeenCalled();
});
