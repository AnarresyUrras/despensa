import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createNormalizedReceiptDraft } from '../../src/domain/receipts/normalizedReceiptDraft.js';
import { NormalizedPurchaseForm } from '../../src/features/spending/NormalizedPurchaseForm.jsx';

afterEach(cleanup);

const locationId = 'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const data = {
  retailers: [],
  locations: [{ id: locationId, type: 'custom', customName: 'Shelf' }],
  products: []
};

function renderReceipt(retailer, onSubmit) {
  const initialDraft = createNormalizedReceiptDraft({
    retailer, date: '2026-12-19', totalCents: 320,
    items: [{ kind: 'product', description: 'Beans', amountCents: 320 }]
  });
  render(<NormalizedPurchaseForm data={data} initialDraft={initialDraft} onSubmit={onSubmit}/>);
  return screen.getByRole('button', { name: 'Einkauf speichern' });
}

test.each(['', ' Andere '])('submits a generic OCR purchase without creating a retailer (%j)', async retailer => {
  const onSubmit = vi.fn();
  const button = renderReceipt(retailer, onSubmit);
  fireEvent.change(screen.getByLabelText('Zuordnung'), { target: { value: 'expense' } });
  fireEvent.click(button);
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    store: retailer.trim(), retailerId: null, createRetailer: false, totalCents: 320
  });
});

test('sends canonical identities for new products and retailers and keeps them stable on retry', async () => {
  const onSubmit = vi.fn().mockRejectedValueOnce(new Error('Retry fixture'));
  const button = renderReceipt('Test Shop', onSubmit);
  fireEvent.change(screen.getByLabelText('Zuordnung'), { target: { value: 'new' } });
  fireEvent.change(screen.getByLabelText('Lagerort'), { target: { value: locationId } });
  fireEvent.change(screen.getByLabelText('Anzahl'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Inhalt je Verpackung'), { target: { value: '400' } });
  fireEvent.change(screen.getByLabelText('Einheit'), { target: { value: 'g' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Neues Geschäft/ }));
  fireEvent.click(button);
  await screen.findByText('Retry fixture');
  const first = onSubmit.mock.calls[0][0];
  const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  expect(first.retailerId).toMatch(new RegExp(`^retailer-${uuid}$`));
  expect(first.newProducts[0].id).toMatch(new RegExp(`^product-${uuid}$`));
  expect(first).toMatchObject({
    createRetailer: true,
    lines: [{ productId: first.newProducts[0].id, locationId, packageCount: 1, packSize: 400, packUnit: 'g' }]
  });
  fireEvent.click(button);
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
  expect(onSubmit.mock.calls[1][0]).toEqual(first);
});
