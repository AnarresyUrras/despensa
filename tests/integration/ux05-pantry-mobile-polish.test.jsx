import { describe, expect, test, beforeEach, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { click, renderExpandedInventoryApp as renderApp, state, type } from '../helpers.jsx';

beforeEach(() => {
  vi.stubGlobal('matchMedia', query => ({ matches: query === '(max-width: 767px)',
    addEventListener() {}, removeEventListener() {} }));
});

// The CSS breakpoint and actual touch sizes also require a browser smoke test.
describe('UX-05: compact pantry disclosures', () => {
  test('retains the active filter and its count when the panel is collapsed', () => {
    renderApp({}, 'Vorrat');
    const before = state();
    const trigger = screen.getByLabelText('Filter', { selector: 'button' });
    const panel = document.getElementById(trigger.getAttribute('aria-controls'));
    expect(panel.getAttribute('data-open')).toBe('false');
    click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    type(within(panel).getByLabelText('Produktstatus'), 'opened');
    expect(trigger.getAttribute('aria-label')).toBe('Filter (1 aktiv)');
    click(trigger);
    expect(panel.getAttribute('data-open')).toBe('false');
    expect(screen.getByText('1 von 1 Produkten')).toBeTruthy();
    click(trigger);
    expect(within(panel).getByLabelText('Produktstatus').value).toBe('opened');
    click(within(panel).getByRole('button', { name: 'Filter zurücksetzen' }));
    expect(trigger.getAttribute('aria-label')).toBe('Filter');
    expect(state()).toEqual(before);
  });

  test('location actions close on Escape and a cancelled deletion preserves the location', () => {
    renderApp({}, 'Vorrat');
    const before = state();
    const region = screen.getByRole('region', { name: 'Schrank 2' });
    const trigger = within(region).getByLabelText('Lagerort Schrank 2 Aktionen', { selector: 'button' });
    const panel = document.getElementById(trigger.getAttribute('aria-controls'));
    click(trigger);
    expect(panel.getAttribute('data-open')).toBe('true');
    const remove = within(panel).getByRole('button', { name: 'Lagerort Schrank 2 löschen' });
    fireEvent.keyDown(remove, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    click(trigger);
    globalThis.confirm.mockReturnValueOnce(false);
    click(remove);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(state()).toEqual(before);
  });

  test('preserves movement navigation, the kitchen toggle and both quantity controls', () => {
    renderApp({}, 'Vorrat');
    const before = state();
    click(screen.getByRole('button', { name: /Bewegungen \(0\)/ }));
    expect(screen.getByText(/Noch keine Bewegungen/)).toBeTruthy();
    click(screen.getByRole('button', { name: 'Bestand' }));
    const view = screen.getByRole('group', { name: 'Produktansicht' });
    expect(within(view).getByRole('button', { name: 'Meine Küche' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getAllByRole('button', { name: 'Geschlossene Packung verbrauchen: Reis' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Geöffnete Packung verbrauchen: Reis' })).toHaveLength(1);
    expect(state()).toEqual(before);
  });
});
