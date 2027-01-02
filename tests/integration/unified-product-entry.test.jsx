import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { InventoryView } from '../../src/features/inventory/InventoryView.jsx';

const source = { id: 'loc-10000000-0000-4000-8000-000000000001', name: 'Schrank A' };
const destination = { id: 'loc-10000000-0000-4000-8000-000000000002', name: 'Schrank B' };
const locations = [source, destination];
const product = { id: 'product-10000000-0000-4000-8000-000000000001', name: 'Test Reis', ean: '1234567890123', stockUnit: 'packages', packSize: 400, packUnit: 'g' };
const stock = { id: 'stock-10000000-0000-4000-8000-000000000001', productId: product.id, locationId: source.id, name: product.name, closed: 3, opened: 0, unit: 'Packungen', min: 0, expiry: '' };
const kitchenLayout = { id: 'kitchen-layout:fictional', walls: [{ id: 'wall:a', name: 'Wand', width: 20, height: 10, furniture: [
  { id: 'f:a', name: 'Map cabinet', type: 'upper-cabinet', color: '#E3EDDF', x: 0, y: 0, width: 4, height: 4, locationId: destination.id }
] }] };
function Harness({ save, addStock, onScan, startEdit, kitchen = false, catalogProducts }) {
  const [stockForm, setStockForm] = useState({ name: '', locationId: source.id, unit: 'Packungen', closed: '1', opened: '0',
    min: '0', expiry: '', ean: '', packSize: '', packUnit: '' });
  const [showStockForm, setShowStockForm] = useState(false);
  return <InventoryView stockView="stock" searchBox={() => null} stockCount={1} stockGroups={[{ cat: source, items: [stock] }, { cat: destination, items: [] }]}
    locations={locations} kitchenLayout={kitchen ? kitchenLayout : undefined} isEditing={() => false} normalizedFreezerLayouts={[]} onMoveStockToFreezer={() => {}}
    existingPantryStock={{ products: [product], catalogProducts, stock: [stock], locations, save }}
    {...{ showStockForm, setShowStockForm, stockForm, setStockForm, addStock, onScan, startEdit }}/>;
}
afterEach(() => vi.unstubAllGlobals());
test.each([false, true])('unified entry searches by name/barcode and chooses correct placement, desktop=%s', desktop => {
  vi.stubGlobal('matchMedia', query => ({ matches: desktop && query === '(min-width: 768px)', addEventListener() {}, removeEventListener() {} }));
  const save = vi.fn(), addStock = vi.fn(), startEdit = vi.fn(), onScan = vi.fn();
  render(<Harness {...{ save, addStock, startEdit, onScan }}/>);
  fireEvent.click(screen.getByRole('button', { name: /Lagerort Schrank A Aktionen/u }));
  expect(screen.getByRole('button', { name: 'Produkt in Schrank A scannen', exact: true })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Produkt hinzufügen', exact: true }));
  const entry = within(screen.getByRole('form', { name: 'Produkt manuell hinzufügen' }));
  fireEvent.change(entry.getByLabelText('Produkt'), { target: { value: '  Test   Reis ' } });
  expect(entry.getByRole('button', { name: 'Neues Produkt im Bestand speichern' }).disabled).toBe(true);
  fireEvent.change(entry.getByLabelText('Produkt'), { target: { value: product.ean } });
  fireEvent.click(entry.getByRole('button', { name: 'Vorhandenes Produkt verwenden: Test Reis', exact: true }));
  const existing = within(screen.getByRole('form', { name: 'Bestand für ein vorhandenes Produkt' }));
  expect(save).not.toHaveBeenCalled();
  expect(addStock).not.toHaveBeenCalled();
  fireEvent.click(existing.getByRole('button', { name: 'Vorhandenen Bestand bearbeiten' }));
  expect(startEdit).toHaveBeenCalledExactlyOnceWith(stock.id);
  expect(save).not.toHaveBeenCalled();
});
test.each([false, true])('selected cabinet plus preselects mapped location, cancellation does not write, desktop=%s', desktop => {
  vi.stubGlobal('matchMedia', query => ({ matches: desktop && query === '(min-width: 768px)', addEventListener() {}, removeEventListener() {} }));
  const save = vi.fn(), addStock = vi.fn(), startEdit = vi.fn(), onScan = vi.fn();
  render(<Harness {...{ save, addStock, startEdit, onScan }} kitchen/>);
  fireEvent.click(screen.getByRole('button', { name: 'Meine Küche', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: /^Wand – Map cabinet:.*Plan/u }));
  const cabinetAdd = screen.getByRole('button', { name: /Produkt hinzufügen: .*Map cabinet/u });
  expect(cabinetAdd.closest('.inventory-location-header')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /Produkt hinzufügen: .*Map cabinet/u })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: /Lagerort .*Map cabinet Aktionen/u }));
  expect(screen.queryByRole('button', { name: /Produkt in .*Map cabinet scannen/u })).toBeNull();
  fireEvent.click(cabinetAdd);
  const entry = within(screen.getByRole('form', { name: 'Produkt manuell hinzufügen' }));
  expect(entry.getByLabelText('Lagerort').value).toBe(destination.id);
  expect(within(entry.getByLabelText('Lagerort')).getAllByRole('group').map(g => g.getAttribute('label'))).toEqual(['Wand', 'Ohne Zuordnung']);
  expect(document.activeElement).toBe(entry.getByLabelText('Produkt'));
  fireEvent.change(entry.getByLabelText('Produkt'), { target: { value: 'reis' } });
  fireEvent.click(entry.getByRole('button', { name: 'Vorhandenes Produkt verwenden: Test Reis', exact: true }));
  let existing = within(screen.getByRole('form', { name: 'Bestand für ein vorhandenes Produkt' }));
  expect(existing.getByLabelText('Zielort').value).toBe(destination.id);
  expect(within(existing.getByLabelText('Zielort')).getAllByRole('group').map(g => g.getAttribute('label'))).toEqual(['Wand', 'Ohne Zuordnung']);
  fireEvent.click(existing.getByRole('button', { name: 'Schließen' }));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Produkt hinzufügen: .*Map cabinet/u }));
  fireEvent.click(screen.getByRole('button', { name: 'Vorhandenes Produkt verwenden: Test Reis', exact: true }));
  existing = within(screen.getByRole('form', { name: 'Bestand für ein vorhandenes Produkt' }));
  fireEvent.click(existing.getByRole('button', { name: 'Im Bestand speichern' }));
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ productId: product.id, locationId: destination.id,
    stockUnit: product.stockUnit, packSize: 400, packUnit: 'g', closed: 1, opened: 0 }), expect.any(Function));
  expect(addStock).not.toHaveBeenCalled();
  expect(startEdit).not.toHaveBeenCalled();
  const desktopScan = document.querySelector('.inventory-kitchen-scan');
  if (desktop) {
    expect(desktopScan).toBeTruthy();
    fireEvent.click(desktopScan);
  } else {
    expect(desktopScan).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Barcode scannen', exact: true }));
  }
  expect(onScan).toHaveBeenCalledExactlyOnceWith(destination.id);
});

test('new product is explicit and catalog-only identity cannot become a duplicate', () => {
  const save = vi.fn(), addStock = vi.fn(), startEdit = vi.fn(), onScan = vi.fn();
  const catalogOnly = { id: 'product-catalog-only', name: 'Catalog tea', stockUnit: null, ean: '' };
  render(<Harness {...{ save, addStock, startEdit, onScan }} catalogProducts={[product, catalogOnly]}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Produkt hinzufügen', exact: true }));
  const entry = within(screen.getByRole('form', { name: 'Produkt manuell hinzufügen' }));
  fireEvent.change(entry.getByLabelText('Produkt'), { target: { value: catalogOnly.name } });
  expect(entry.getByRole('button', { name: 'Vorhandenes Produkt verwenden: Catalog tea' }).disabled).toBe(true);
  expect(entry.getByRole('button', { name: 'Neues Produkt im Bestand speichern' }).disabled).toBe(true);
  fireEvent.change(entry.getByLabelText('Produkt'), { target: { value: 'New fictional product' } });
  expect(addStock).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(entry.getByRole('button', { name: 'Neues Produkt im Bestand speichern' }));
  expect(addStock).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});
