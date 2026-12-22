import { describe, expect, it } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderApp, state, goTab, type } from '../helpers.jsx';

const cook = (slot, mealId, name) => ({ id: `cook:${slot}`, slot, mealId, name, instanceId: `fixture:${slot}` });

describe('Dashboard without redundant quick actions', () => {
  it('keeps receipt and inventory entry points in their own sections', () => {
    renderApp({}, 'Übersicht');
    const before = state();
    expect(screen.queryByRole('region', { name: 'Schnellaktionen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Kassenbon scannen' })).toBeNull();
    goTab('Vorrat');
    fireEvent.click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
    expect(screen.getByRole('heading', { name: 'Produkt manuell hinzufügen' })).toBeTruthy();
    type(screen.getByPlaceholderText('z. B. Basmatireis'), 'Test draft');
    goTab('Übersicht');
    goTab('Vorrat');
    fireEvent.click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
    expect(screen.getByPlaceholderText('z. B. Basmatireis').value).toBe('Test draft');
    goTab('Einkaufsliste');
    expect(screen.getByRole('button', { name: 'Kassenbon scannen' })).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it.each([
    [[], 1],
    [[cook(1, 'm1', 'Linsen')], 2],
    [[cook(2, 'm2', 'Gulasch')], 1]
  ])('opens a free cooking slot directly without modifying data (%j)', (cooks, slot) => {
    renderApp({ cooks }, 'Übersicht');
    const before = state();
    const card = within(screen.getByRole('article', { name: `Kochen ${slot}` }));
    fireEvent.click(card.getByRole('button', { name: `Rezept wählen – Kochen ${slot}` }));
    expect(screen.getByRole('dialog', { name: `Rezept für „Kochen ${slot}“` })).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it('exposes Kochmodus directly for both occupied slots without replacing either recipe', () => {
    renderApp({ cooks: [cook(1, 'm1', 'Linsen'), cook(2, 'm2', 'Gulasch')] }, 'Übersicht');
    const before = state();
    expect(screen.getAllByRole('button', { name: 'Kochmodus starten' })).toHaveLength(2);
    expect(screen.queryByRole('dialog', { name: /Rezept für „Kochen/ })).toBeNull();
    expect(state()).toEqual(before);
  });
});
