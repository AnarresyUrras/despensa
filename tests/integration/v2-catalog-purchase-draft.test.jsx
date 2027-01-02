import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { OffersView } from '../../src/features/catalog/OffersView.jsx';
import { normalizedOfferEdit, observeNormalizedOffer, projectNormalizedOffers } from '../../src/features/catalog/normalizedOffers.js';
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

test('confirmed paid prices appear with unit reference, no invented targets, and hidden inventory can receive manual reference', () => {
  const paid = { id: 'product-paid', name: 'Paid beans', packSize: 500, packUnit: 'g', stockUnit: 'cans' };
  const location={id:'loc-00000000-0000-4000-8000-000000000005',name:'Fixture cabinet',type:'custom'};
  const hidden = { ...paid, id: 'product-00000000-0000-4000-8000-000000000004', name: 'Unpriced carrots',defaultLocationId:location.id };
  const timeline = [{ key: 'paid', productId: paid.id, date: '2026-03-16', retailer: { label: 'Fixture shop' },
    source: 'purchase', kind: 'unknown', amountCents: 199, packSize: 500, packUnit: 'g', packageCount: 1 }];
  const rows = projectNormalizedOffers([paid, hidden], new Map(), timeline);
  const startEdit = vi.fn();
  const saveCatalog = vi.fn((id,draft)=>normalizedOfferEdit(observeNormalizedOffer(rows.find(row=>row.id===id)),draft,id,[location]));
  const props = { catalogForm: {name: ''}, locations: [location], catalogCount: 1,
    catalogView: rows.filter(row => row.hasReferencePrice), untrackedProducts: rows.filter(row => !row.hasReferencePrice),
    searchBox: () => null, isEditing: () => false, shopsOf, lastPrice, offerStock: () => 1,
    openHistory: {}, verdictFor, offerPrice: {}, startEdit, saveCatalog, cancelEdit: vi.fn(),
    setCatalogForm: vi.fn(), normalizedData: { storageVersion: 2, householdId: 'fixture-household' } };
  const { rerender } = render(<OffersView {...props}/>);
  const list = screen.getByRole('group', { name: /Produkte/iu });
  expect(list.textContent).toContain('Paid beans');
  expect(list.textContent).not.toContain('Unpriced carrots');
  expect(screen.getAllByText(/3,98/).length).toBeGreaterThan(0);
  expect(screen.queryByText(/0,00/)).toBeNull();
  expect(screen.getByText('Bestätigter Einkauf')).toBeTruthy();
  expect(screen.getByText('Geschätzt üblich', {exact:true})).toBeTruthy();
  expect(screen.getByText(/Grundpreis üblich:.*3,98/u)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Produkt', exact: true }));
  fireEvent.change(screen.getByLabelText('Vorhandenem Produkt einen Referenzpreis geben'), { target: { value: hidden.id } });
  expect(startEdit).toHaveBeenCalledWith(hidden.id);
  rerender(<OffersView {...props} isEditing={id => id === hidden.id}/>);
  expect(screen.getByDisplayValue(hidden.name)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Durchschnittsgewicht pro Stück (g)'),{target:{value:'125'}});
  const saveButton=screen.getByRole('button',{name:'Speichern',exact:true});
  expect(saveButton.disabled).toBe(false);
  expect([...saveButton.closest('form').querySelectorAll('input,select')].filter(e=>!e.checkValidity()).map(e=>[e.value,e.validationMessage])).toEqual([]);
  fireEvent.click(saveButton);
  expect(saveCatalog.mock.results[0].value).toMatchObject({product:{id:hidden.id,averageItemGrams:125},offer:null});
  expect(list.textContent).not.toContain('Unpriced carrots');
});


test('shows the real past purchase after package-unit correction without fabricating a current litre price', () => {
  const product = { id: 'product-paid', name: 'Fictional beverage', packSize: 500, packUnit: 'ml', stockUnit: 'packages' };
  const paid = { key: 'paid-pieces', productId: product.id, date: '2026-03-16', retailer: { label: 'Fixture shop' },
    source: 'purchase', kind: 'unknown', amountCents: 396, packSize: 1, packUnit: 'pieces', packageCount: 4 };
  const rows = projectNormalizedOffers([product], new Map(), [paid]);
  const props = { catalogForm: {name: ''}, locations: [], catalogCount: 1, catalogView: rows.filter(row => row.hasReferencePrice),
    searchBox: () => null, isEditing: () => false, shopsOf, lastPrice, offerStock: () => 4,
    openHistory: {}, verdictFor, offerPrice: {}, startEdit: vi.fn(), normalizedData: { storageVersion: 2, householdId: 'fixture-household' } };
  render(<OffersView {...props}/>);
  expect(screen.getByRole('group', { name: 'Produkte', exact: true }).textContent).toContain('Fictional beverage');
  const detail = screen.getByRole('region', { name: 'Details: Fictional beverage' });
  expect(detail.textContent).toContain('500 ml');
  expect(detail.textContent).toContain('3,96');
  expect(detail.textContent).toContain('0,99');
  expect(detail.textContent).toContain('Einheit nicht vergleichbar');
  expect(detail.textContent).not.toContain(' / l');
  expect(detail.querySelector('.ux07-price-summary').textContent).toBe('Üblicher Preis–Zielpreis–Bester Preis–');
  expect(screen.getByRole('button', { name: 'Gekauft', exact: true }).disabled).toBe(true);
});
