import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../../src/App.jsx';
import { goTab, renderApp, state } from '../helpers.jsx';
import { KitchenLayoutEditor } from '../../src/features/inventory/KitchenLayoutEditor.jsx';
import { KITCHEN_LAYOUT_ID } from '../../src/features/inventory/kitchenLayoutPersistence.js';

const button = name => screen.getByRole('button', { name, exact: true });
function openDraft() {
  fireEvent.click(button('Meine Küche'));
  fireEvent.click(button('Küchenlayout bearbeiten'));
  fireEvent.click(button('Wand bearbeiten'));
  fireEvent.change(screen.getByLabelText('Name', { exact: true }), { target: { value: 'Fictional wall' } });
  fireEvent.click(button('Wand übernehmen'));
}

test('saves a kitchen in local mode, preserves inventory and reloads the same wall', () => {
  const view = renderApp({}, 'Vorrat');
  const before = state();
  openDraft();
  fireEvent.click(button('Küchenlayout speichern'));
  const after = state();
  expect(after.kitchenLayouts).toHaveLength(1);
  expect(after.kitchenLayouts[0]).toMatchObject({ id: KITCHEN_LAYOUT_ID, walls: [{ name: 'Fictional wall' }] });
  expect({ ...after, kitchenLayouts: before.kitchenLayouts }).toEqual(before);
  view.unmount();
  render(<App/>);
  goTab('Vorrat');
  fireEvent.click(button('Meine Küche'));
  expect(button('Fictional wall')).toBeTruthy();
  fireEvent.click(button('Küchenlayout bearbeiten'));
  expect(button('Fictional wall').getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('button', { name: 'Küchenwand 1' })).toBeNull();
  fireEvent.click(button('Küchenlayout speichern'));
  expect(state().kitchenLayouts).toEqual(after.kitchenLayouts);
});

test('a failed local write keeps the editor draft and previous cache, and permits retry', () => {
  renderApp({}, 'Vorrat');
  const before = state();
  openDraft();
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage unavailable'); });
  try {
    fireEvent.click(button('Küchenlayout speichern'));
    expect(screen.getByText(/Dein Entwurf bleibt erhalten/)).toBeTruthy();
    expect(button('Fictional wall')).toBeTruthy();
    expect(state()).toEqual(before);
  } finally {
    spy.mockRestore();
  }
  fireEvent.click(button('Küchenlayout speichern'));
  expect(state().kitchenLayouts[0].walls[0].name).toBe('Fictional wall');
});

test('opens a new draft with one empty wall and the full catalog, and cancels without writing', () => {
  renderApp({}, 'Vorrat');
  const before = state();
  fireEvent.click(button('Meine Küche'));
  fireEvent.click(button('Küchenlayout bearbeiten'));
  expect(button('Küchenwand 1').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('img', { name: 'Entwurf Küchenwand 1' })).toBeTruthy();
  const catalog = screen.getByRole('region', { name: 'Möbel hinzufügen' });
  expect(within(catalog).getAllByRole('button')).toHaveLength(13);
  expect(screen.queryByRole('button', { name: 'Küchenwand 1 – Oberschrank bearbeiten' })).toBeNull();
  expect(state()).toEqual(before);
  fireEvent.click(within(catalog).getByRole('button', { name: 'Oberschrank hinzufügen' }));
  expect(button('Küchenwand 1 – Oberschrank bearbeiten')).toBeTruthy();
  expect(state()).toEqual(before);
  fireEvent.click(button('Abbrechen'));
  expect(screen.getByText(/Beispielansicht/)).toBeTruthy();
  expect(state()).toEqual(before);
  fireEvent.click(button('Küchenlayout bearbeiten'));
  expect(screen.queryByRole('button', { name: 'Küchenwand 1 – Oberschrank bearbeiten' })).toBeNull();
  fireEvent.click(button('Unterschrank hinzufügen'));
  fireEvent.click(button('Küchenlayout speichern'));
  const after = state();
  expect(after.kitchenLayouts[0].walls).toEqual([expect.objectContaining({
    name: 'Küchenwand 1', width: 24, height: 14,
    furniture: [expect.objectContaining({ type: 'lower-cabinet', locationId: expect.any(String) })]
  })]);
  const generated = after.categories.find(location => location.id === after.kitchenLayouts[0].walls[0].furniture[0].locationId);
  expect(generated.name).toBe('Küchenwand 1 – Unterschrank');
  expect({ ...after, kitchenLayouts: before.kitchenLayouts, categories: before.categories }).toEqual(before);
});

test('preserves a previously saved layout with intentionally no walls', () => {
  const initialLayout = { id: KITCHEN_LAYOUT_ID, walls: [] };
  const onApply = vi.fn();
  render(<KitchenLayoutEditor initialLayout={initialLayout} categories={[]} onApply={onApply} onCancel={vi.fn()} persistent/>);
  expect(screen.queryByRole('button', { name: 'Küchenwand 1' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Möbel hinzufügen' })).toBeNull();
  fireEvent.click(button('Küchenlayout speichern'));
  expect(onApply).toHaveBeenCalledWith(initialLayout);
});

test('creates named non-furniture objects and maps an existing pantry location without touching stock', () => {
  renderApp({}, 'Vorrat');
  const before = state();
  openDraft();
  const objects = screen.getByRole('group', { name: 'Aufbewahrungsobjekte' });
  fireEvent.click(within(objects).getByRole('button', { name: 'Obstschale hinzufügen' }));
  fireEvent.click(within(objects).getByRole('button', { name: 'Aufbewahrungsobjekt hinzufügen' }));
  fireEvent.click(button('Fictional wall – Aufbewahrungsobjekt bearbeiten'));
  fireEvent.change(screen.getByLabelText('Name', { exact: true }), { target: { value: 'Fruit basket' } });
  fireEvent.change(screen.getByLabelText('Lagerort zuordnen'), { target: { value: before.categories[0].id } });
  fireEvent.click(button('Möbel übernehmen'));
  fireEvent.click(button('Küchenlayout speichern'));
  const after = state();
  expect(after.kitchenLayouts[0].walls[0].furniture).toEqual([
    expect.objectContaining({ type: 'fruit-bowl', name: 'Obstschale', locationId: expect.any(String) }),
    expect.objectContaining({ type: 'storage-object', name: 'Fruit basket', locationId: before.categories[0].id })
  ]);
  const autoLocation = after.categories.find(location => location.id === after.kitchenLayouts[0].walls[0].furniture[0].locationId);
  expect(autoLocation.name).toBe('Fictional wall – Obstschale');
  expect({ ...after, kitchenLayouts: before.kitchenLayouts, categories: before.categories }).toEqual(before);
  const picker = screen.getByRole('combobox', { name: 'Lagerobjekt auswählen' });
  expect(within(picker).getByRole('option', { name: /^Fictional wall – Fruit basket/ })).toBeTruthy();
});
