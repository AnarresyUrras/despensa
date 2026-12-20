import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fromNormalizedRows, selectResolvedStock } from '../../src/domain/normalizedHousehold.js';
import { selectHouseholdTotals, selectMeals } from '../../src/domain/householdSelectors.js';
import { FreezerView } from '../../src/features/freezer/FreezerView.jsx';
import { StockFreezerTransfer } from '../../src/features/inventory/StockFreezerTransfer.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

const household = 'b828c2d3-e14a-4fb9-8971-df3c6bdb0f6f';
const freezer = 'loc-9a7b5cf7-d891-44ce-b886-3810d8f6dd09';
const pantry = 'loc-9a7b5cf7-d891-44ce-b886-3810d8f6dd10';
const product = 'product-9a7b5cf7-d891-44ce-b886-3810d8f6dd11';
const map = createFreezerLayout({ name: 'Fiktive TK', levels: 2, rows: 1, columns: 1 });
const box = map.compartments[1];
const row = (kind, id, fields) => ({ household_id: household, kind, id, data: { id, ...fields } });
const stock = row('stock', 'fixture-peas', { productId: product, locationId: pantry, closed: 3, opened: 1, openedRemaining: 100, min: 0 });
const rows = [
  row('location', freezer, { type: 'custom', customName: 'Gefrierschrank' }),
  row('location', pantry, { type: 'custom', customName: 'Vorrat' }),
  row('product', product, { name: 'Erbsen', ean: '', categoryId: null,
    defaultLocationId: pantry, stockUnit: 'bags', packSize: 400, packUnit: 'g' }),
  stock, row('freezer_layout', map.id, map),
  row('meal', 'soup', { name: 'Fiktive Suppe', date: '2026-01-01', portions: 20, small: 0, location: map.name, box: map.compartments[0].id })
];

test('the v2 move uses the map, waits for confirmation, and retains the placement the user saw', async () => {
  const resolved = selectResolvedStock(fromNormalizedRows(rows, household))[0];
  const assign = vi.fn(async () => true);
  const component = render(<StockFreezerTransfer product={resolved} layouts={[map]} onAssign={assign}/>);
  fireEvent.click(screen.getByRole('button', { name: 'TK-Fach auswählen: Erbsen' }));
  expect(screen.getByRole('button', { name: 'TK-Fach speichern' }).disabled).toBe(true);
  fireEvent.click(within(screen.getByRole('group', { name: 'Ebene im Plan' })).getByRole('button', { name: 'Untere Ebene' }));
  fireEvent.click(screen.getByRole('button', { name: `Box auswählen: ${box.name}` }));
  expect(assign).not.toHaveBeenCalled();
  component.rerender(<StockFreezerTransfer product={{ ...resolved, locationId: freezer, freezerBoxId: map.compartments[0].id }}
    layouts={[map]} onAssign={assign}/>);
  fireEvent.click(screen.getByRole('button', { name: 'TK-Fach speichern' }));
  expect(assign).toHaveBeenCalledExactlyOnceWith({
    stockId: resolved.id, freezerLayoutId: map.id, freezerBoxId: box.id,
    expectedLocationId: pantry, expectedFreezerBoxId: null
  });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'TK-Fach speichern' })).toBeNull());
});

test('moved normalized stock is visible in Bestand on the right level without counting as portions', () => {
  const changedRows = rows.map(x => x === stock ? { ...stock, data: { ...stock.data, locationId: freezer, freezerBoxId: box.id } } : x);
  const data = fromNormalizedRows(changedRows, household);
  const items = selectResolvedStock(data);
  const totals = selectHouseholdTotals(data);
  render(<FreezerView totalPortions={totals.totalPortions} freezerView="stock"
    showMealForm={false} layouts={data.freezerLayouts} stock={items} stockForFreezerPlan={items}
    meals={data.freezerMeals} mealsView={selectMeals(data.freezerMeals, '', 'new', '', 'all')}
    searchBox={() => null} mealStatus="all" mealCat="" mealSort="new" isEditing={() => false}
    fileUrls={{}} plannedByMeal={{}} openRecipes={{}}/>);
  expect(screen.getByText('20 Portionen fertiger Gerichte')).toBeTruthy();
  const inventory = within(screen.getByRole('group', { name: `Bestand – ${map.name}` }));
  const level = within(inventory.getByRole('region', { name: 'Ebene 2' }));
  expect(level.getByText('Erbsen')).toBeTruthy();
  expect(level.getByText(`Zutat · 1.300 g · ${box.name}`)).toBeTruthy();
  expect(data.stock[0]).toMatchObject({ closed: 3, opened: 1, openedRemaining: 100 });
});
