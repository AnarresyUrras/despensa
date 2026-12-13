import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppNavigation } from '../../src/components/layout/AppShell.jsx';

const button = name => screen.getByRole('button', { name });
const navigation = () => screen.getByRole('navigation', { name: 'Hauptnavigation' });
const destinations = [
  ['Übersicht', 'home'], ['Vorrat', 'stock'], ['Gefrierschrank', 'freezer'],
  ['Einkaufsliste', 'shopping'], ['Angebote', 'offers'], ['Ausgaben', 'spending']
];

afterEach(cleanup);

describe('UX-02 responsive navigation', () => {
  test('preserves all six destination identifiers and exposes only one control per destination', () => {
    const navigate = vi.fn();
    render(<AppNavigation tab="home" onNavigate={navigate} />);
    for (const [label, id] of destinations) {
      const controls = within(navigation()).getAllByRole('button', { name: label });
      expect(controls).toHaveLength(1);
      fireEvent.click(controls[0]);
      expect(navigate).toHaveBeenLastCalledWith(id);
    }
    expect(navigate).toHaveBeenCalledTimes(6);
  });

  test('current destination follows the controlled tab without marking More as a page', () => {
    const navigate = vi.fn();
    const { rerender } = render(<AppNavigation tab="home" onNavigate={navigate} />);
    expect(button('Übersicht').getAttribute('aria-current')).toBe('page');
    rerender(<AppNavigation tab="offers" onNavigate={navigate} />);
    expect(button('Übersicht').hasAttribute('aria-current')).toBe(false);
    expect(button('Angebote').getAttribute('aria-current')).toBe('page');
    expect(button('Mehr').classList.contains('active')).toBe(true);
    expect(button('Mehr').hasAttribute('aria-current')).toBe(false);
  });

  test('desktop collapse can be toggled without changing destination', () => {
    const navigate = vi.fn();
    render(<AppNavigation tab="stock" onNavigate={navigate} />);
    expect(navigation().dataset.collapsed).toBe('false');
    fireEvent.click(button('Navigation einklappen'));
    expect(navigation().dataset.collapsed).toBe('true');
    expect(button('Navigation ausklappen').getAttribute('aria-expanded')).toBe('false');
    expect(button('Vorrat').getAttribute('aria-current')).toBe('page');
    fireEvent.click(button('Navigation ausklappen'));
    expect(navigation().dataset.collapsed).toBe('false');
    expect(navigate).not.toHaveBeenCalled();
  });

  test('More discloses the secondary destinations and closes after selection', () => {
    const navigate = vi.fn();
    render(<AppNavigation tab="home" onNavigate={navigate} />);
    const more = button('Mehr');
    const panel = document.getElementById(more.getAttribute('aria-controls'));
    expect(panel.contains(button('Ausgaben'))).toBe(true);
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(navigation().dataset.moreOpen).toBe('true');
    fireEvent.click(button('Ausgaben'));
    expect(navigate).toHaveBeenCalledWith('spending');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);
  });

  test('Escape closes More and restores focus to its trigger', () => {
    render(<AppNavigation tab="home" onNavigate={vi.fn()} />);
    const more = button('Mehr');
    fireEvent.click(more);
    button('Angebote').focus();
    fireEvent.keyDown(button('Angebote'), { key: 'Escape' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);
  });

  test('outside pointer and keyboard focus dismiss More', () => {
    render(<><AppNavigation tab="home" onNavigate={vi.fn()} /><button type="button">Extern</button></>);
    const more = button('Mehr');
    fireEvent.click(more);
    fireEvent.pointerDown(button('Extern'));
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    fireEvent.blur(more, { relatedTarget: button('Extern') });
    expect(more.getAttribute('aria-expanded')).toBe('false');
  });

  test('pending navigation guard disables all controls and closes More', () => {
    const navigate = vi.fn();
    const { rerender } = render(<AppNavigation tab="home" onNavigate={navigate} />);
    fireEvent.click(button('Mehr'));
    rerender(<AppNavigation tab="home" disabled onNavigate={navigate} />);
    for (const control of within(navigation()).getAllByRole('button')) {
      expect(control.disabled).toBe(true);
      fireEvent.click(control);
    }
    expect(navigate).not.toHaveBeenCalled();
    expect(button('Mehr').getAttribute('aria-expanded')).toBe('false');
    rerender(<AppNavigation tab="home" onNavigate={navigate} />);
    expect(button('Mehr').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button('Vorrat'));
    expect(navigate).toHaveBeenCalledWith('stock');
  });
});
