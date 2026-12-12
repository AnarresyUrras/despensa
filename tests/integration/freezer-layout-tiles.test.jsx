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
    expect(tile.textContent).toBe('2 P.');
    expect(tile.querySelector('img').getAttribute('src')).toBe('https://example.invalid/signed-photo');
    expect(fallback.querySelector('svg')).toBeTruthy();
    fireEvent.error(tile.querySelector('img'));
    expect(tile.querySelector('svg')).toBeTruthy();
    fireEvent.click(tile);
    expect(within(screen.getByRole('form', { name: 'Gericht verschieben' })).getByText('Test soup – Lagerort ändern')).toBeTruthy();
  });
});
