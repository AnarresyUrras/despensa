import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { KitchenLayoutEditor } from '../../src/features/inventory/KitchenLayoutEditor.jsx';
import { InventoryView } from '../../src/features/inventory/InventoryView.jsx';

const category = { id: 'cat:a', name: 'Fictional pantry' };
const categories = [category];
const layout = { id: 'layout:a', walls: [{ id: 'wall:a', name: 'Wand A', width: 20, height: 10,
  furniture: [{ id: 'item:a', name: 'Schrank A', type: 'upper-cabinet', color: '#E3EDDF',
    x: 0, y: 0, width: 4, height: 3, locationId: category.id }] }] };
const button = name => screen.getByRole('button', { name, exact: true });
const change = (label, value) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });

function openEditor(initialLayout = layout) {
  const onApply = vi.fn();
  const onCancel = vi.fn();
  render(<KitchenLayoutEditor initialLayout={initialLayout} categories={categories} onApply={onApply} onCancel={onCancel}/>);
  return { onApply, onCancel };
}

test('adds a named wall and mapped furniture to a draft without mutating its initial layout', () => {
  const before = structuredClone(layout);
  const { onApply } = openEditor();
  fireEvent.click(button('Wand hinzufügen'));
  change('Name', 'Wand B');
  fireEvent.click(button('Wand übernehmen'));
  fireEvent.click(button('Möbel hinzufügen'));
  change('Name', 'Regal B');
  change('Möbeltyp', 'shelf');
  change('Lagerort zuordnen', category.id);
  fireEvent.click(button('Möbel übernehmen'));
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(button('Entwurf übernehmen'));
  const next = onApply.mock.calls[0][0];
  expect(next.walls).toHaveLength(2);
  expect(next.walls[1].furniture[0]).toMatchObject({ name: 'Regal B', type: 'shelf', locationId: category.id });
  expect(layout).toEqual(before);
});

test('rejects overlapping furniture and preserves the invalid draft for correction', () => {
  const { onApply } = openEditor();
  fireEvent.click(button('Möbel hinzufügen'));
  change('Name', 'Second cabinet');
  const precision = screen.getByText('Position und Maße manuell eingeben').closest('details');
  expect(precision.open).toBe(false);
  precision.open = true;
  change('Position X', '0');
  fireEvent.click(button('Möbel übernehmen'));
  expect(screen.getByRole('alert').textContent).toMatch(/überlappen/);
  expect(screen.getByLabelText('Name').value).toBe('Second cabinet');
  expect(button('Entwurf übernehmen').disabled).toBe(true);
  change('Position X', '4');
  fireEvent.click(button('Möbel übernehmen'));
  fireEvent.click(button('Entwurf übernehmen'));
  expect(onApply.mock.calls[0][0].walls[0].furniture).toHaveLength(2);
});

test('cancels the entire draft after removing furniture without committing any change', () => {
  const { onApply, onCancel } = openEditor();
  fireEvent.click(button('Schrank A entfernen'));
  expect(screen.queryByRole('button', { name: 'Schrank A entfernen' })).toBeNull();
  fireEvent.click(button('Abbrechen'));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onApply).not.toHaveBeenCalled();
  expect(layout.walls[0].furniture).toHaveLength(1);
});

test('applies a temporary kitchen draft to the pantry without writing stock', () => {
  const product = { id: 'stock:a', name: 'Fictional rice', location: category.name, closed: 3, opened: 1, unit: 'Packungen' };
  const stockGroups = [{ cat: category, items: [product] }];
  const before = structuredClone(stockGroups);
  const consumeStock = vi.fn();
  const saveStock = vi.fn();
  const deleteStock = vi.fn();
  render(<InventoryView stockView="stock" viewControl={null} catNames={[category.name]} stockGroups={stockGroups}
    stockCount={1} searchBox={() => null} isEditing={() => false} kitchenLayout={layout}
    consumeStock={consumeStock} saveStock={saveStock} deleteStock={deleteStock}/>);
  fireEvent.click(button('Meine Küche'));
  fireEvent.click(button('Küchenlayout bearbeiten'));
  fireEvent.click(button('Schrank A bearbeiten'));
  change('Name', 'New cabinet name');
  fireEvent.click(button('Möbel übernehmen'));
  fireEvent.click(button('Entwurf übernehmen'));
  const kitchen = screen.getByRole('region', { name: 'Meine Küche – Wandansicht' });
  expect(within(kitchen).getByRole('button', { name: /^New cabinet name:.*Plan/ })).toBeTruthy();
  fireEvent.click(button('Liste'));
  fireEvent.click(button('Meine Küche'));
  expect(screen.getByRole('button', { name: /^New cabinet name:.*Plan/ })).toBeTruthy();
  expect(stockGroups).toEqual(before);
  expect(consumeStock).not.toHaveBeenCalled();
  expect(saveStock).not.toHaveBeenCalled();
  expect(deleteStock).not.toHaveBeenCalled();
});


test('places new furniture in free space without asking for coordinates', () => {
  const { onApply } = openEditor();
  fireEvent.click(button('Möbel hinzufügen'));
  change('Name', 'New shelf');
  expect(screen.getByText('Position und Maße manuell eingeben').closest('details').open).toBe(false);
  fireEvent.click(button('Möbel übernehmen'));
  fireEvent.click(button('Entwurf übernehmen'));
  expect(onApply.mock.calls[0][0].walls[0].furniture[1]).toMatchObject({ x: 4, y: 0, width: 4, height: 3 });
});


test('renames a cabinet whose original storage location was removed', () => {
  const onApply = vi.fn();
  render(<KitchenLayoutEditor initialLayout={layout} categories={[]} onApply={onApply} onCancel={vi.fn()}/>);
  fireEvent.click(button('Schrank A bearbeiten'));
  change('Name', 'Renamed cabinet');
  expect(screen.getByLabelText('Lagerort zuordnen').value).toBe(category.id);
  fireEvent.click(button('Möbel übernehmen'));
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(button('Entwurf übernehmen'));
  expect(onApply.mock.calls[0][0].walls[0].furniture[0]).toMatchObject({ name: 'Renamed cabinet', locationId: category.id });
});
