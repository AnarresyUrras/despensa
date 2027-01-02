import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { InventoryView } from '../../src/features/inventory/InventoryView.jsx';
import { CatalogProductSummary } from '../../src/features/catalog/CatalogProductSummary.jsx';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';
import { renderApp, state } from '../helpers.jsx';

const products = [
  { id: 'p-one', name: 'Fictional beans', packSize: 400, unit: 'g', packSizeKnown: true,
    usualPrice: 2, usualRetailer: 'REWE', bestPrice: 1.5, targetPrice: 1.7, averageItemGrams: 10,
    defaultLocationId: 'loc:a', priceHistory: [{ shop: 'REWE', date: '2026-01-03', price: 2, size: 400 }] },
  { id: 'p-two', name: 'Fictional beans', packSize: 500, unit: 'g', packSizeKnown: true, usualPrice: 8,
    defaultLocationId: 'loc:b', priceHistory: [] }
];
const locations = [{ id: 'loc:a', name: 'Original A' }, { id: 'loc:b', name: 'Original B' }, { id: 'loc:c', name: 'Original C' }];
const stock = [
  { id: 's1', productId: 'p-one', name: products[0].name, locationId: 'loc:a', location: 'Original A', closed: 3, opened: 1, unit: 'Dosen', min: 5 },
  { id: 's2', productId: 'p-one', name: products[0].name, locationId: 'loc:b', location: 'Original B', closed: 1, opened: 0, unit: 'Dosen' },
  { id: 's3', productId: 'p-two', name: products[1].name, locationId: 'loc:c', location: 'Original C', closed: 99, opened: 0, unit: 'Dosen' }
];
const furniture = (id, name, x, locationId) => ({ id, name, type: 'upper-cabinet', color: '#E3EDDF', x, y: 0, width: 4, height: 4, locationId });
const kitchenLayout = { id: 'fixture-kitchen', walls: [
  { id: 'wall:a', name: 'Fixture wall', width: 20, height: 10, furniture: [furniture('f:a', 'Cupboard A', 0, 'loc:a'), furniture('f:b', 'Cupboard B', 4, 'loc:b')] }
] };
const groups = locations.map(cat => ({ cat, items: stock.filter(row => row.locationId === cat.id) }));
const modal = () => within(screen.getByRole('dialog', { name: products[0].name }));

test('opens the exact product from the kitchen, retains the selected wall and returns focus without inventory writes', async () => {
  const renderPriceEditor = vi.fn(product => <button type="button">Edit safe price: {product.id}</button>);
  const saveStock = vi.fn(), consumeStock = vi.fn(), deleteStock = vi.fn();
  const before = structuredClone(stock);
  render(<InventoryView stockView="stock" initialProductView="kitchen" locations={locations} stockGroups={groups}
    kitchenLayout={kitchenLayout} stockCount={stock.length} searchBox={() => null} isEditing={() => false}
    productDetail={{ products, renderPriceEditor }} {...{ saveStock, consumeStock, deleteStock }}/>);
  const cabinet = screen.getByRole('button', { name: /^Fixture wall – Cupboard A:.*Plan/ });
  fireEvent.click(cabinet);
  const disclosure = screen.getByRole('button', { name: 'Produkt ein- oder ausklappen: Fictional beans' });
  expect(disclosure.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: 'Details: Fictional beans' })).toBeNull();
  fireEvent.click(disclosure);
  const opener = screen.getByRole('button', { name: 'Details: Fictional beans' });
  opener.focus();
  fireEvent.click(opener);
  expect(modal().getByText('400 g')).toBeTruthy();
  expect(modal().getByText('Üblicher Supermarkt: REWE')).toBeTruthy();
  expect(modal().getByText(/Grundpreis üblich:.*5,00.*kg/)).toBeTruthy();
  expect(modal().getByText('Fixture wall – Cupboard A', { selector: 'b' })).toBeTruthy();
  expect(modal().getByText('Fixture wall – Cupboard B', { selector: 'b' })).toBeTruthy();
  expect(modal().queryByText('Original C')).toBeNull();
  expect(modal().getByText('Mindestbestand: 5')).toBeTruthy();
  expect(modal().getByRole('button', { name: 'Edit safe price: p-one' })).toBeTruthy();
  expect(renderPriceEditor).toHaveBeenLastCalledWith(products[0]);
  expect(modal().getByText('REWE · 3.1.2026')).toBeTruthy();
  fireEvent.click(modal().getByRole('button', { name: 'Schließen' }));
  await waitFor(() => expect(document.activeElement).toBe(opener));
  expect(cabinet.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Geschlossene Packung verbrauchen: Fictional beans' })).toBeTruthy();
  expect(saveStock).not.toHaveBeenCalled();
  expect(consumeStock).not.toHaveBeenCalled();
  expect(deleteStock).not.toHaveBeenCalled();
  expect(stock).toEqual(before);
});

test.each(['de','es','en'])('omits unsupported unit rates and keeps exact product placement identity in %s', lang => {
  const { t } = i18n.forLocale(lang);
  const formats = createLocaleFormatters(lang);
  const { rerender } = render(<CatalogProductSummary product={{ ...products[0], packSizeKnown: false }} stock={stock}
    locations={locations} t={t} formats={formats}/>);
  expect(screen.queryByText(t('catalog.detail.usualUnitPrice', { price: '–' }))).toBeNull();
  expect(document.querySelector('.catalog-product-summary').textContent).not.toContain('/ kg');
  expect(screen.getByText('Original A', { selector: 'b' })).toBeTruthy();
  expect(screen.getByText('Original B', { selector: 'b' })).toBeTruthy();
  expect(screen.queryByText('Original C')).toBeNull();
  expect(screen.getAllByText(new RegExp(t('inventory.unit.cans')))).toHaveLength(2);
  rerender(<CatalogProductSummary product={{ ...products[0], usualPrice: 0 }} stock={stock} locations={locations} t={t} formats={formats}/>);
  expect(document.querySelector('.catalog-product-summary').textContent).not.toContain('/ kg');
  rerender(<CatalogProductSummary product={{ ...products[0], unit: undefined }} t={t} formats={formats}/>);
  expect(document.querySelector('.catalog-product-summary').textContent).not.toContain('/ kg');
  rerender(<CatalogProductSummary product={{ ...products[0], unit: 'ml' }} t={t} formats={formats}/>);
  expect(document.querySelector('.catalog-product-summary').textContent).toContain('/ l');
});

test.each(['de','es','en'])('offers summary retains explicit unavailable comparable price in %s without inventing a rate', lang => {
  const { t } = i18n.forLocale(lang);
  const formats = createLocaleFormatters(lang);
  const unknown = t('catalog.detail.usualUnitPrice', { price: '–' });
  const { rerender } = render(<CatalogProductSummary product={{ ...products[0], usualPrice: null, packSize: 500, unit: 'ml' }}
    showUnavailableUnitRate t={t} formats={formats}/>);
  expect(screen.getByText(unknown)).toBeTruthy();
  expect(document.querySelector('.catalog-product-summary').textContent).not.toContain('/ l');
  rerender(<CatalogProductSummary product={{ ...products[0], packSizeKnown: false }} showUnavailableUnitRate t={t} formats={formats}/>);
  expect(screen.getByText(unknown)).toBeTruthy();
  rerender(<CatalogProductSummary product={{ ...products[0], unit: 'ml' }} showUnavailableUnitRate t={t} formats={formats}/>);
  expect(screen.queryByText(unknown)).toBeNull();
  expect(document.querySelector('.catalog-product-summary').textContent).toContain('/ l');
});

test('stock product entry and Offers share the same summary without leaving the inventory route', () => {
  const catalog = [{ ...products[0], id: 'c1', defaultLocation: 'Schrank 1' }];
  const items = [{ ...stock[0], productId: 'c1', location: 'Schrank 1', locationId: undefined }];
  renderApp({ catalog, stock: items }, 'Vorrat');
  fireEvent.click(screen.getByRole('button', { name: 'Lagerort Schrank 1' }));
  const before = state();
  fireEvent.click(screen.getByRole('button', { name: 'Details: Fictional beans' }));
  expect(modal().getByText('Üblicher Supermarkt: REWE')).toBeTruthy();
  fireEvent.click(modal().getByRole('button', { name: 'Schließen' }));
  expect(state()).toEqual(before);
  fireEvent.click(screen.getByRole('button', { name: 'Angebote' }));
  const offers = within(screen.getByRole('region', { name: 'Details: Fictional beans' }));
  expect(offers.getByText('Üblicher Supermarkt: REWE')).toBeTruthy();
  expect(offers.getByText('Schrank 1', { selector: 'b' })).toBeTruthy();
});
