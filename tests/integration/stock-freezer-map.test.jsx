import { expect, test } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../../src/App.jsx';
import { shoppingStockSelection } from '../../src/domain/reviewedShoppingPurchase.js';
import { STOCK_FREEZER_OPTION } from '../../src/domain/stockFreezerPlacement.js';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';
import { expandInventoryGroups, field, goExpandedInventoryTab as goTab, renderApp, state } from '../helpers.jsx';

const freezer = createFreezerLayout({ name: 'Fiktive große TK', levels: 2, rows: 1, columns: 1 });
const box = freezer.compartments[1];
const recipe = {
  id: 'sauce', date: '2026-01-01', name: 'Testsoße', portions: 0,
  recipeIngredients: [{ name: 'Rinderhack oder gemischtes Hackfleisch', qty: 800, unit: 'g' }]
};
const soup = { id: 'soup', name: 'Testsuppe', date: '2026-01-01', small: 0, portions: 20,
  box: freezer.compartments[0].id, location: freezer.name };

test('puts one product in Vorrat and the TK map, retains it on reload and links the remaining recipe shortage', async () => {
  const app = renderApp({ stock: [], freezerMeals: [recipe, soup], freezerLayouts: [freezer],
    cooks: [{ slot: 1, mealId: recipe.id }] });
  goTab('Vorrat');
  fireEvent.click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
  const form = screen.getByRole('button', { name: 'Im Bestand speichern' }).closest('form');
  fireEvent.change(within(form).getByLabelText('Produkt'), { target: { value: 'Hackfleisch gemischt' } });
  fireEvent.change(within(form).getByLabelText('Lagerort'), { target: { value: STOCK_FREEZER_OPTION } });
  fireEvent.click(screen.getByRole('button', { name: 'Im Bestand speichern' }));
  expect(screen.getByText('Bitte eine vorhandene Box im Gefrierplan auswählen.')).toBeTruthy();
  expect(state().stock).toHaveLength(0);
  fireEvent.click(within(screen.getByRole('group', { name: 'Ebene im Plan' })).getByRole('button', { name: 'Untere Ebene' }));
  fireEvent.click(screen.getByRole('button', { name: `Box auswählen: ${box.name}` }));
  fireEvent.change(field('Füllmenge'), { target: { value: '700' } });
  fireEvent.change(field('Füllmengeneinheit'), { target: { value: 'g' } });
  fireEvent.click(screen.getByRole('button', { name: 'Im Bestand speichern' }));

  const [product] = state().stock;
  expect(product).toMatchObject({ name: 'Hackfleisch gemischt', freezerBoxId: box.id,
    location: 'Gefrierschrank', closed: 1, opened: 0, packSize: 700, packUnit: 'g' });
  expect(state().freezerMeals).toHaveLength(2);
  expect(shoppingStockSelection(product, state().categories).locationId).toBeTruthy();
  app.unmount();
  render(<App/>);
  goTab('Gefrierschrank');
  expect(screen.getByText('20 Portionen fertiger Gerichte')).toBeTruthy();
  const inventory = within(screen.getByRole('group', { name: `Bestand – ${freezer.name}` }));
  const level = within(inventory.getByRole('region', { name: 'Ebene 2' }));
  expect(level.getByText('Hackfleisch gemischt')).toBeTruthy();
  expect(level.getByText('Hackfleisch gemischt').closest('details').open).toBe(true);
  expect(level.getByText(`Zutat · 700 g · ${box.name}`)).toBeTruthy();
  const search = screen.getByRole('textbox', { name: 'Gericht oder Zutat suchen…' });
  fireEvent.change(search, { target: { value: 'Hack' } });
  expect(screen.getByText('Hackfleisch gemischt')).toBeTruthy();
  expect(screen.queryByText('Testsuppe')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Leer \(/ }));
  expect(screen.queryByText('Hackfleisch gemischt')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Alle', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Lagerorte' }));
  fireEvent.click(within(screen.getByRole('group', { name: `Ebene – ${freezer.name}` })).getByRole('button', { name: 'Untere Ebene' }));
  const map = within(screen.getByRole('region', { name: `Raster – ${freezer.name}` }));
  const tileBox = within(map.getByRole('region', { name: `${box.name}, 0 Portionen` }));
  expect(tileBox.getByText('Hackfleisch gemischt')).toBeTruthy();
  expect(tileBox.getByText('Zutat · 700 g')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Gefrierschrank löschen' }));
  expect(screen.getByRole('alert').textContent).toContain('Zutaten im Vorrat');

  goTab('Übersicht');
  fireEvent.click(screen.getByRole('button', { name: 'Zutaten und Vorrat' }));
  fireEvent.click(screen.getByRole('button', { name: /Aus Vorrat auswählen.*Testsoße/ }));
  fireEvent.change(screen.getByRole('searchbox', { name: 'Vorrat und TK durchsuchen' }), { target: { value: 'TK Hack' } });
  const result = within(screen.getByRole('group', { name: 'TK' })).getByRole('radio', { name: /Hackfleisch gemischt.*Fiktive große TK.*Box 2.*700 g/ });
  fireEvent.click(result);
  fireEvent.click(screen.getByRole('button', { name: 'Für dieses Rezept verwenden' }));
  await screen.findByText('100 g fehlen');
  expect(state().freezerMeals.find(x => x.id === recipe.id).recipeIngredients[0].stockId).toBe(product.id);
  expect(state().stock).toHaveLength(1);
}, 15_000);

test('retains placement when editing quantities, and clears it when moved to a cupboard', () => {
  renderApp({ freezerLayouts: [freezer], stock: [{ id: 's1', name: 'Erbsen', location: 'Gefrierschrank',
    freezerBoxId: box.id, closed: 1, opened: 0, unit: 'Packungen' }] });
  goTab('Vorrat');
  const edit = () => {
    expandInventoryGroups();
    fireEvent.click(screen.getByRole('button', { name: 'Erbsen Aktionen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Erbsen bearbeiten' }));
  };
  edit();
  expect(field('Lagerort').value).toBe(STOCK_FREEZER_OPTION);
  fireEvent.change(field('Geschlossene Packungen'), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(state().stock[0]).toMatchObject({ closed: 2, freezerBoxId: box.id });
  edit();
  const cupboard = within(field('Lagerort')).getByRole('option', { name: 'Schrank 1' });
  fireEvent.change(field('Lagerort'), { target: { value: cupboard.value } });
  expect(field('Lagerort').value).toBe(cupboard.value);
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(screen.queryByText('Bitte einen eindeutigen, vorhandenen Lagerort auswählen.')).toBeNull();
  expect(state().stock[0]).toMatchObject({ closed: 2, location: 'Schrank 1', freezerBoxId: '' });
});
