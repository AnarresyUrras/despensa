import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../src/App.jsx';
import { createInventoryActions } from '../../src/features/inventory/inventoryActions.js';
import { InventoryView } from '../../src/features/inventory/InventoryView.jsx';
import { fromNormalizedRows, selectNormalizedLocationOptions, selectNormalizedStockGroups, toNormalizedRows } from '../../src/domain/normalizedHousehold.js';
import { useState } from 'react';
import { localePreferenceKey } from '../../src/i18n/localePreference.js';
import { goTab, renderApp, state } from '../helpers.jsx';

const locations = [
  { id: 'cat:schrank-1', name: 'Schrank 1' },
  { id: 'cat:schrank-2', name: 'Schrank 2' },
  { id: 'cat:unmapped', name: 'Keller' },
  { id: 'cat:freezer-stock', name: 'Gefrierschrank' }
];
const furniture = (id, locationId, x = 0) => ({ id, name: 'Unterschrank 2', locationId, x, y: 1, width: 3, height: 3, type: 'lower-cabinet', color: '#AABBCC' });
const layout = { id: 'kitchen-layout:household', walls: [
  { id: 'wall-a', name: 'Puzzle wand', width: 16, height: 10, furniture: [furniture('cab-a', locations[0].id)] },
  { id: 'wall-b', name: 'Fensterwand', width: 16, height: 10, furniture: [furniture('cab-b', locations[1].id), furniture('cab-c', locations[0].id, 4)] }
] };
const button = name => screen.getByRole('button', { name, exact: true });
const openManual = () => {
  fireEvent.click(button('Manuell hinzufügen'));
  return within(screen.getByRole('form', { name: 'Produkt manuell hinzufügen' }));
};
function openRename(name) {
  fireEvent.click(button(`Lagerort ${name} Aktionen`));
  fireEvent.click(button(`Lagerort ${name} umbenennen`));
  return within(screen.getByRole('form', { name: 'Lagerort umbenennen' }));
}

test('manual stock selection distinguishes walls, groups unmapped locations, and saves the original ID choice', () => {
  renderApp({ categories: locations, kitchenLayouts: [layout] }, 'Vorrat');
  const form = openManual();
  const selector = form.getByLabelText('Lagerort');
  const options = within(selector);
  expect(options.getByRole('option', { name: 'Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2 · Schrank 1' }).value).toBe(locations[0].id);
  expect(options.getByRole('option', { name: 'Fensterwand – Unterschrank 2 · Schrank 2' }).value).toBe(locations[1].id);
  expect(options.getAllByRole('group').map(group => group.getAttribute('label'))).toEqual(['Fensterwand', 'Fensterwand / Puzzle wand', 'Ohne Zuordnung', 'Tiefkühlung']);
  expect(within(options.getByRole('group', { name: 'Fensterwand' })).getByRole('option').value).toBe(locations[1].id);
  expect(within(options.getByRole('group', { name: 'Fensterwand / Puzzle wand' })).getByRole('option').value).toBe(locations[0].id);
  expect(within(options.getByRole('group', { name: 'Ohne Zuordnung' })).getByRole('option', { name: 'Keller' }).value).toBe(locations[2].id);
  expect(within(options.getByRole('group', { name: 'Tiefkühlung' })).getByRole('option', { name: 'Gefrierschrank' }).value).toBe(locations[3].id);
  fireEvent.change(selector, { target: { value: locations[1].id } });
  fireEvent.change(form.getByLabelText('Produkt'), { target: { value: 'Fictional beans' } });
  fireEvent.click(form.getByRole('button', { name: 'Im Bestand speichern' }));
  expect(state().stock.find(item => item.name === 'Fictional beans').location).toBe('Schrank 2');
});

test.each([
  ['es', 'Despensa', 'Añadir a mano', 'Añadir producto a mano', 'Ubicación', 'Elige una opción',
    'Sin asignar', 'Armario 1', 'Acciones de la ubicación Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2', 'Renombrar ubicación Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2', 'Renombrar ubicación', 'Nombre nuevo', 'Guardar', 'Escribe un nombre.'],
  ['en', 'Pantry', 'Add manually', 'Add a product manually', 'Location', 'Choose an option',
    'Not mapped', 'Cabinet 1', 'Actions for location Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2', 'Rename location Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2', 'Rename location', 'New name', 'Save', 'Enter a name.']
])('location grouping and rename use the active %s locale with localized built-in names and unchanged saved furniture', async (
  locale, tab, open, manualTitle, field, placeholder, unmapped, defaultName, actions, rename, renameTitle, renameField, save, blank
) => {
  localStorage.setItem(localePreferenceKey(null), locale);
  renderApp({ categories: locations, kitchenLayouts: [layout] }, tab);
  fireEvent.click(button(open));
  const select = within(screen.getByRole('form', { name: manualTitle })).getByLabelText(field);
  expect(within(select).getByRole('option', { name: placeholder }).value).toBe('');
  expect(within(select).getByRole('group', { name: unmapped })).toBeTruthy();
  expect(within(select).getByRole('option', {
    name: 'Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2 · ' + defaultName
  }).value).toBe(locations[0].id);
  fireEvent.click(button(actions));
  fireEvent.click(button(rename));
  const form = within(screen.getByRole('form', { name: renameTitle }));
  expect(form.getByLabelText(renameField).value).toBe(defaultName);
  fireEvent.click(form.getByRole('button', { name: save }));
  expect(state().categories[0].name).toBe('Schrank 1');
  expect(screen.getByRole('heading', { name: 'Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2', exact: true })).toBeTruthy();
  fireEvent.click(button(actions));
  fireEvent.click(button(rename));
  const reopened = within(screen.getByRole('form', { name: renameTitle }));
  fireEvent.change(reopened.getByLabelText(renameField), { target: { value: ' ' } });
  fireEvent.click(reopened.getByRole('button', { name: save }));
  await waitFor(() => expect(reopened.getByRole('alert').textContent).toBe(blank));
});

test('rename is explicit, rejects blank and duplicate names, preserves draft on failure, and reloads all references', async () => {
  const view = renderApp({ categories: locations, kitchenLayouts: [layout] }, 'Vorrat');
  const before = state();
  expect(screen.queryByRole('button', { name: 'Lagerort Gefrierschrank umbenennen' })).toBeNull();
  let form = openRename('Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2');
  expect(form.getByLabelText('Neuer Name').value).toBe('Schrank 1');
  fireEvent.change(form.getByLabelText('Neuer Name'), { target: { value: '   ' } });
  fireEvent.click(form.getByRole('button', { name: 'Speichern' }));
  expect(form.getByRole('alert').textContent).toBe('Bitte einen Namen eingeben.');
  fireEvent.change(form.getByLabelText('Neuer Name'), { target: { value: '  kELLER  ' } });
  fireEvent.click(form.getByRole('button', { name: 'Speichern' }));
  expect(form.getByRole('alert').textContent).toBe('Diesen Lagerort gibt es schon.');
  fireEvent.click(form.getByRole('button', { name: 'Abbrechen' }));
  expect(state()).toEqual(before);
  form = openRename('Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2');
  const name = '  Backzutaten oben  ';
  fireEvent.change(form.getByLabelText('Neuer Name'), { target: { value: name } });
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage unavailable'); });
  try {
    fireEvent.click(form.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(form.getByRole('alert').textContent).toContain('Entwurf bleibt erhalten'));
    expect(form.getByLabelText('Neuer Name').value).toBe(name);
    expect(state()).toEqual(before);
    expect(screen.getByRole('heading', { name: 'Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2' })).toBeTruthy();
  } finally { spy.mockRestore(); }
  fireEvent.click(form.getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(screen.queryByRole('form', { name: 'Lagerort umbenennen' })).toBeNull());
  const after = state();
  expect(after.categories[0]).toEqual({ id: locations[0].id, name: 'Backzutaten oben' });
  expect(after.stock).toEqual(before.stock.map(item => ({ ...item, location: 'Backzutaten oben' })));
  expect(after.catalog).toEqual(before.catalog.map(item => ({ ...item, defaultLocation: 'Backzutaten oben' })));
  expect(after.kitchenLayouts).toEqual(before.kitchenLayouts);
  expect(after.freezerMeals).toEqual(before.freezerMeals);
  expect(after.freezerLog).toEqual(before.freezerLog);
  view.unmount();
  render(<App/>);
  goTab('Vorrat');
  expect(screen.getByRole('heading', { name: 'Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2' })).toBeTruthy();
  const manual = openManual();
  expect(within(manual.getByLabelText('Lagerort')).getByRole('option', { name: 'Puzzle wand – Unterschrank 2; Fensterwand – Unterschrank 2 · Backzutaten oben' }).value).toBe(locations[0].id);
  fireEvent.click(manual.getByRole('button', { name: 'Schließen' }));
  fireEvent.click(button('Meine Küche'));
  expect(screen.getByRole('button', { name: /^Puzzle wand – Unterschrank 2:.*Backzutaten oben.*Plan/ })).toBeTruthy();
});

const normalizedId = 'loc-10000000-0000-4000-8000-000000000001';
const householdId = '00000000-0000-4000-8000-000000000001';
const productId = 'product-10000000-0000-4000-8000-000000000002';
const normalizedLayout = { ...layout, walls: [{ ...layout.walls[0], furniture: [furniture('cab-a', normalizedId)] }] };
const normalizedRows = [
  { kind: 'location', id: normalizedId, data: { id: normalizedId, type: 'cabinet', number: 1, customName: null } },
  { kind: 'product', id: productId, data: { id: productId, name: 'Fictional rice', ean: '', categoryId: null, defaultLocationId: normalizedId, packSize: null, packUnit: null, stockUnit: 'packages' } },
  { kind: 'stock', id: 'stock-rice', data: { id: 'stock-rice', productId, locationId: normalizedId, closed: 2, opened: 0, openedRemaining: null, min: 0 } },
  { kind: 'kitchen_layout', id: normalizedLayout.id, data: normalizedLayout }
];
function NormalizedHarness({ rpc }) {
  const [data, setData] = useState(() => fromNormalizedRows(normalizedRows, householdId));
  const [stockForm, setStockForm] = useState({ name: '', locationId: normalizedId, unit: 'Packungen', closed: '1', opened: '0', min: '0', expiry: '', ean: '', packSize: '', packUnit: '' });
  const [showStockForm, setShowStockForm] = useState(false);
  const actions = createInventoryActions({ supabase: {}, dataRef: { current: data }, stockForm, setStockForm, setShowStockForm,
    setScanned: () => {}, setMessage: () => {},
    runInventoryWorkflow: async (workflow, request, onSaved) => {
      if (!rpc(workflow, request)) return false;
      if (workflow === 'rename_normalized_pantry_location') {
        const rows = toNormalizedRows(data, householdId).map(row => row.id === request.locationId ? { ...row, data: { ...row.data, customName: request.name } } : row);
        setData(fromNormalizedRows(rows, householdId));
        onSaved();
      }
      return true;
    } });
  return <InventoryView stockView="stock" searchBox={() => null} stockCount={data.stock.length}
    stockGroups={selectNormalizedStockGroups(data).map(({ location, items }) => ({ cat: location, items }))}
    locations={selectNormalizedLocationOptions(data)} kitchenLayout={data.kitchenLayouts[0]} onMoveStockToFreezer={() => {}}
    isEditing={() => false} {...{ stockForm, setStockForm, showStockForm, setShowStockForm }} {...actions}/>;
}

test('v2 sends only the stable ID and observed name; confirmed sync updates the selector without changing its value', async () => {
  const rpc = vi.fn(() => true);
  render(<NormalizedHarness rpc={rpc}/>);
  const manual = openManual();
  expect(manual.getByLabelText('Lagerort').value).toBe(normalizedId);
  const form = openRename('Puzzle wand – Unterschrank 2');
  fireEvent.change(form.getByLabelText('Neuer Name'), { target: { value: 'Vorrat oben' } });
  fireEvent.click(form.getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(manual.getByLabelText('Lagerort').selectedOptions[0].textContent).toBe('Puzzle wand – Unterschrank 2 · Vorrat oben'));
  expect(manual.getByLabelText('Lagerort').value).toBe(normalizedId);
  expect(rpc).toHaveBeenLastCalledWith('rename_normalized_pantry_location', { locationId: normalizedId, expectedName: 'Schrank 1', name: 'Vorrat oben' });
  fireEvent.change(manual.getByLabelText('Produkt'), { target: { value: 'Fictional tea' } });
  fireEvent.click(manual.getByRole('button', { name: 'Im Bestand speichern' }));
  expect(rpc).toHaveBeenLastCalledWith('create_normalized_manual_stock', expect.objectContaining({ locationId: normalizedId, freezerBoxId: null, name: 'Fictional tea' }));
});
