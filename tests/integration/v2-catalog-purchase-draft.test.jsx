import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { OffersView } from '../../src/features/catalog/OffersView.jsx';
import { projectNormalizedOffers } from '../../src/features/catalog/normalizedOffers.js';
import { lastPrice, shopsOf, verdictFor } from '../../src/features/catalog/priceRules.js';
import { NORMALIZED_KINDS } from '../../src/domain/normalizedHousehold.js';

test('v2 catalog waits for confirmed offer data and opens purchase review without buying immediately', () => {
  const pid = 'product-00000000-0000-4000-8000-000000000001';
  const lid = 'loc-00000000-0000-4000-8000-000000000002';
  const product = { id: pid, name: 'Fictional beans', ean: '', categoryId: null, defaultLocationId: lid,
    stockUnit: 'cans', packSize: 400, packUnit: 'g' };
  const location = { id: lid, type: 'custom', customName: 'Fixture cabinet' };
  const catalogView = projectNormalizedOffers([product], new Map([[pid, { usualCents: 500, targetCents: 300, observations: [{
    id: '00000000-0000-4000-8000-000000000003', date: '2026-03-16', shop: 'Fixture shop', amountCents: 275, size: 400, unit: 'g'
  }] }]]));
  const data = Object.fromEntries(Object.keys(NORMALIZED_KINDS).map(key => [key, []]));
  const onNormalizedPurchase = vi.fn();
  const buyProduct = vi.fn();
  const props = { catalogForm: {name: ''}, locations: [{ ...location, name: 'Fixture cabinet' }],
    catalogCount: 1, catalogView, searchBox: () => null, isEditing: () => false,
    shopsOf, lastPrice, offerStock: () => 0, openHistory: {}, verdictFor, offerPrice: {}, buyProduct,
    normalizedData: { ...data, storageVersion: 2, householdId: 'fixture-household', products: [product], locations: [location] },
    onNormalizedPurchase };
  const startEdit = vi.fn();
  const { rerender } = render(<OffersView {...props} startEdit={startEdit} normalizedOffersReady={false}/>);
  const edit = screen.getByRole('button', { name: 'Bearbeiten', exact: true });
  expect(edit.disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Preis erfassen', exact: true }).disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Löschen', exact: true }).disabled).toBe(true);
  fireEvent.click(edit);
  expect(startEdit).not.toHaveBeenCalled();
  rerender(<OffersView {...props} startEdit={startEdit} normalizedOffersReady/>);
  expect(edit.disabled).toBe(false);
  fireEvent.click(edit);
  expect(startEdit).toHaveBeenCalledWith(pid);

  const row = screen.getByRole('row', { name: /Fixture shop/ });
  fireEvent.click(row.querySelectorAll('button')[1]);
  expect(screen.getAllByDisplayValue('Fictional beans')).toHaveLength(2);
  expect(screen.getAllByDisplayValue('2.75')).toHaveLength(2);
  expect(screen.getByDisplayValue('Fixture cabinet')).toBeTruthy();
  expect(buyProduct).not.toHaveBeenCalled();
  expect(onNormalizedPurchase).not.toHaveBeenCalled();
});
