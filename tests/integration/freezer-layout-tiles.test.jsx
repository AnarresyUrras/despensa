import { describe, expect, test, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { FreezerLayoutView } from '../../src/features/freezer/FreezerLayoutView.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

describe('FREEZER-01: meal photo tiles', () => {
  test('renders existing signed photos and a fallback for missing or failed photos', () => {
    const layout = createFreezerLayout({ name: 'Test freezer', levels: 1, rows: 1, columns: 1 });
    const base = { portions: 2, small: 1, location: layout.name, box: layout.compartments[0].id };
    const meals = [{ ...base, id: 'a', name: 'Test soup', photoPath: 'test/photo.webp' },
      { ...base, id: 'b', name: 'Test stew' }];
    render(<FreezerLayoutView layouts={[layout]} meals={meals} update={vi.fn()} setMessage={vi.fn()}
      onMoveMeal={vi.fn()} fileUrls={{ 'test/photo.webp': 'https://example.invalid/signed-photo' }}/>);
    const tile = screen.getByRole('button', { name: /Test soup zuordnen/ });
    const fallback = screen.getByRole('button', { name: /Test stew zuordnen/ });
    expect(within(tile).getByText('Test soup')).toBeTruthy();
    expect(within(tile).getByText('2 P.')).toBeTruthy();
    expect(within(fallback).getByText('Test stew')).toBeTruthy();
    expect(within(fallback).getByText('2 P.')).toBeTruthy();
    expect(fallback.querySelector('img')).toBeNull();
    expect(tile.querySelector('img').getAttribute('src')).toBe('https://example.invalid/signed-photo');
    expect(fallback.querySelector('svg')).toBeTruthy();
    fireEvent.error(tile.querySelector('img'));
    expect(tile.querySelector('img')).toBeNull();
    expect(tile.querySelector('.freezer-plan-tile-icon')).toBeTruthy();
    expect(within(tile).getByText('Test soup')).toBeTruthy();
    fireEvent.click(tile);
    expect(within(screen.getByRole('form', { name: 'Gericht verschieben' })).getByText('Test soup – Lagerort ändern')).toBeTruthy();
  });
});


test('UX-06: keeps the compact plan searchable with the original drop targets and unassigned portions', () => {
  const layout = createFreezerLayout({ name: 'Fictional freezer', levels: 1, rows: 1, columns: 2 });
  const meals = [
    { id: 'm1', name: 'Fictional soup', portions: 3, small: 1, location: layout.name, box: layout.compartments[0].id },
    { id: 'm2', name: 'Fictional stew', portions: 2, small: 0, location: 'Legacy freezer', box: 'Legacy box' }
  ];
  const before = structuredClone({ layout, meals });
  const update = vi.fn();
  render(<FreezerLayoutView layouts={[layout]} meals={meals} update={update} setMessage={vi.fn()} onMoveMeal={vi.fn()}/>);
  const grid = screen.getByRole('region', { name: `Raster – ${layout.name}` });
  expect(grid.tabIndex).toBe(0);
  const occupied = within(grid).getByRole('region', { name: 'Box 1, 3 Portionen' });
  expect(occupied.getAttribute('data-freezer-drop-box')).toBe(layout.compartments[0].id);
  expect(occupied.getAttribute('data-drop-active')).toBe('false');
  expect(within(occupied).getByText('Fictional soup')).toBeTruthy();
  const unassigned = screen.getByRole('region', { name: 'Nicht zugeordnet' });
  const unassignedTile = within(unassigned).getByRole('button', { name: /Fictional stew zuordnen/ });
  expect(within(unassignedTile).getByText('2 P.')).toBeTruthy();
  expect(unassignedTile.draggable).toBe(false);
  fireEvent.change(screen.getByPlaceholderText('Gericht suchen…'), { target: { value: 'soup' } });
  const match = within(grid).getByRole('region', { name: 'Box 1, 3 Portionen, Treffer' });
  expect(match.getAttribute('data-match')).toBe('true');
  expect(within(match).getByRole('button', { name: /Fictional soup zuordnen/ }).getAttribute('data-match')).toBe('true');
  expect(within(unassigned).getByText('Keine Treffer.')).toBeTruthy();
  expect({ layout, meals }).toEqual(before);
  expect(update).not.toHaveBeenCalled();
});
