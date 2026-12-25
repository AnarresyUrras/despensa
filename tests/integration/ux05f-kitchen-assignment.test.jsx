import { expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { KitchenLayoutView } from '../../src/features/inventory/KitchenLayoutView.jsx';
import { replaceKitchenLayout } from '../../src/features/inventory/kitchenLayoutPersistence.js';

const item = (id, locationId, type = 'lower-cabinet') => ({
  id, name: 'Schrank', type, color: '#E3EDDF', x: 0, y: 0, width: 4, height: 4, locationId
});
const layout = { id: 'kitchen-layout:household', walls: [
  { id: 'wall:a', name: 'Wand A', width: 10, height: 10, furniture: [item('a', null), { ...item('oven', null, 'oven'), name: 'Ofen', x: 5 }] },
  { id: 'wall:b', name: 'Wand B', width: 10, height: 10, furniture: [item('b', 'loc:b')] }
] };
const groups = [
  { cat: { id: 'loc:b', name: 'Belegt' }, items: [{ id: 'p:b', name: 'Reis' }] },
  { cat: { id: 'loc:a', name: 'Frei' }, items: [{ id: 'p:a', name: 'Hafer' }] },
  { cat: { id: 'virtual', name: 'Sonstige' }, items: [], virtual: true }
];
const button = name => screen.getByRole('button', { name, exact: true });
const select = () => screen.getByRole('combobox', { name: 'Lagerort zuordnen' });
const plan = (wall, name = 'Schrank') => screen.getByRole('button', { name: new RegExp('^' + wall + ' – ' + name + ':.*Plan') });
const picker = () => screen.getByRole('combobox', { name: 'Möbel auswählen' });

function Harness({ initial = layout, desktop = false, onSave, preview = false }) {
  const [snapshot, setSnapshot] = useState({ kitchenLayouts: [initial], stock: groups[0].items, categories: groups.map(group => group.cat) });
  const [selected, setSelected] = useState(null);
  return <KitchenLayoutView layout={snapshot.kitchenLayouts[0]} groups={groups} isPreview={preview} desktop={desktop}
    selectedLocationId={selected} onSelectLocation={setSelected} onApplyLayout={(next, expected) => {
      onSave?.(next, expected);
      setSnapshot(current => replaceKitchenLayout(current, expected, next));
      return true;
    }}/>;
}

for (const desktop of [false, true]) {
  test('direct assignment, change, unlink and cancel from plan and native selector; desktop=' + desktop, async () => {
    const before = structuredClone(layout), originalGroups = structuredClone(groups);
    const onSave = vi.fn();
    render(<Harness desktop={desktop} onSave={onSave}/>);
    expect(plan('Wand A')).toBeTruthy();
    expect(within(picker()).getByRole('option', { name: /^Wand A – Schrank/ })).toBeTruthy();
    expect(within(picker()).queryByRole('option', { name: /Ofen/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Wand A – Ofen:.*Plan/ })).toBeNull();
    fireEvent.click(plan('Wand A'));
    fireEvent.click(button('Lagerort zuordnen'));
    expect(document.activeElement).toBe(select());
    expect(Array.from(select().querySelectorAll('optgroup')).map(g => g.label)).toEqual(['Ohne Zuordnung', 'Zugeordnet']);
    expect(within(select()).getByRole('option', { name: /Frei.*1 Produkt/ }).value).toBe('loc:a');
    expect(within(select()).getByRole('option', { name: /Belegt.*1 Produkt.*Wand B – Schrank/ }).value).toBe('loc:b');
    expect(within(select()).queryByRole('option', { name: /Sonstige/ })).toBeNull();
    fireEvent.change(select(), { target: { value: 'loc:a' } });
    fireEvent.click(button('Abbrechen'));
    expect(onSave).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(plan('Wand A'));

    fireEvent.change(picker(), { target: { value: '' } });
    fireEvent.change(picker(), { target: { value: 'a' } });
    fireEvent.click(button('Lagerort zuordnen'));
    fireEvent.change(select(), { target: { value: 'loc:a' } });
    fireEvent.click(button('Zuordnen'));
    await screen.findByRole('button', { name: 'Zuordnung ändern' });
    expect(plan('Wand A').getAttribute('aria-label')).toContain('Frei');
    expect(onSave.mock.calls[0][1]).toEqual(before);
    expect(onSave.mock.calls[0][0].walls[0].furniture[0]).toEqual({ ...before.walls[0].furniture[0], locationId: 'loc:a' });
    expect(onSave.mock.calls[0][0].walls[1]).toEqual(before.walls[1]);
    expect(document.activeElement).toBe(picker());

    fireEvent.click(button('Zuordnung ändern'));
    fireEvent.change(select(), { target: { value: 'loc:b' } });
    expect(screen.getByText(/bleibt auch den anderen Möbeln/)).toBeTruthy();
    fireEvent.click(button('Zuordnen'));
    await screen.findByRole('button', { name: 'Zuordnung ändern' });
    expect(onSave.mock.calls[1][0].walls[1]).toEqual(before.walls[1]);
    fireEvent.click(button('Zuordnung aufheben'));
    const form = screen.getByRole('form', { name: 'Zuordnung: Wand A – Schrank' });
    fireEvent.click(within(form).getByRole('button', { name: 'Zuordnung aufheben' }));
    await screen.findByRole('button', { name: 'Lagerort zuordnen' });
    expect(onSave.mock.calls[2][0]).toEqual(before);
    expect(button('Wand A').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button('Wand B'));
    expect(plan('Wand B').getAttribute('aria-label')).toContain('Belegt');
    expect(layout).toEqual(before);
    expect(groups).toEqual(originalGroups);
  });
}

test('invalidated snapshot cannot overwrite the more recent layout; retry failure leaves input', async () => {
  const onApplyLayout = vi.fn().mockResolvedValue(false);
  const props = { layout, groups, isPreview: false, onApplyLayout };
  const { rerender } = render(<KitchenLayoutView {...props}/>);
  fireEvent.click(plan('Wand A'));
  fireEvent.click(button('Lagerort zuordnen'));
  fireEvent.change(select(), { target: { value: 'loc:a' } });
  fireEvent.click(button('Zuordnen'));
  expect((await screen.findByRole('alert')).textContent).toContain('Zuordnung nicht gespeichert');
  expect(select().value).toBe('loc:a');
  const current = structuredClone(layout);
  current.walls[0].name = 'Neue Wand';
  rerender(<KitchenLayoutView {...props} layout={current}/>);
  fireEvent.click(button('Zuordnen'));
  expect(screen.getByRole('alert').textContent).toContain('inzwischen geändert');
  expect(onApplyLayout).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Abbrechen'));
  expect(plan('Neue Wand')).toBeTruthy();
});

test('preview never saves and a delayed callback cannot close a newer assignment', async () => {
  const onApplyLayout = vi.fn().mockResolvedValue(false);
  const props = { layout, groups, onApplyLayout };
  const { rerender } = render(<KitchenLayoutView {...props} isPreview/>);
  fireEvent.click(plan('Wand A'));
  expect(screen.queryByRole('button', { name: 'Lagerort zuordnen' })).toBeNull();
  rerender(<KitchenLayoutView {...props} isPreview={false}/>);
  fireEvent.click(button('Lagerort zuordnen'));
  fireEvent.change(select(), { target: { value: 'loc:a' } });
  fireEvent.click(button('Zuordnen'));
  await screen.findByRole('alert');
  const old = onApplyLayout.mock.calls[0][2];
  fireEvent.click(button('Abbrechen'));
  fireEvent.click(button('Lagerort zuordnen'));
  act(() => old());
  expect(select()).toBeTruthy();
  expect(select().value).toBe('');
  expect(onApplyLayout).toHaveBeenCalledTimes(1);
});

test('derived labels update on wall and furniture renames without rewriting the saved raw names', async () => {
  const before = structuredClone(layout);
  const onSave = vi.fn();
  const { container } = render(<Harness onSave={onSave}/>);
  fireEvent.click(button('Küchenlayout bearbeiten'));
  fireEvent.click(button('Wand bearbeiten'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Neue Wand' } });
  fireEvent.click(button('Wand übernehmen'));
  expect(button('Neue Wand – Schrank bearbeiten')).toBeTruthy();
  fireEvent.click(button('Neue Wand – Schrank bearbeiten'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Neues Regal' } });
  expect(screen.getByText('Neue Wand – Neues Regal', { selector: 'p' })).toBeTruthy();
  fireEvent.click(button('Möbel übernehmen'));
  fireEvent.click(button('Entwurf übernehmen'));
  expect(plan('Neue Wand', 'Neues Regal')).toBeTruthy();
  expect(container.querySelector('.kitchen-elevation text').textContent).toBe('Neue Wand – Neues Regal');
  const saved = onSave.mock.calls[0][0];
  expect(saved.walls[0].furniture[0]).toEqual({ ...before.walls[0].furniture[0], name: 'Neues Regal' });
  expect(saved.walls[1]).toEqual(before.walls[1]);
  expect(layout).toEqual(before);
});
