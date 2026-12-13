import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QuickActions } from '../../src/features/dashboard/QuickActions.jsx';
import { renderApp, state, goTab, type } from '../helpers.jsx';

const actions = () => within(screen.getByRole('region', { name: 'Schnellaktionen' }));
const cook = (slot, mealId, name) => ({ id: `cook:${slot}`, slot, mealId, name, instanceId: `fixture:${slot}` });

function clickAction(name) {
  fireEvent.click(actions().getByRole('button', { name }));
}

describe('UX-03 dashboard quick actions', () => {
  it('opens the existing inventory form without inserting a product', () => {
    renderApp({}, 'Übersicht');
    const before = state();
    clickAction('Einlagern');
    expect(screen.getByRole('heading', { level: 1, name: 'Vorrat' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Produkt manuell hinzufügen' })).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it('preserves an unfinished inventory form when reopening it from the dashboard', () => {
    renderApp({}, 'Übersicht');
    clickAction('Einlagern');
    type(screen.getByPlaceholderText('z. B. Basmatireis'), 'Test draft');
    goTab('Übersicht');
    clickAction('Einlagern');
    expect(screen.getByPlaceholderText('z. B. Basmatireis').value).toBe('Test draft');
  });

  it.each([
    [[], 1],
    [[cook(1, 'm1', 'Linsen')], 2],
    [[cook(2, 'm2', 'Gulasch')], 1]
  ])('opens the first free cooking slot without modifying data (%j)', (cooks, slot) => {
    renderApp({ cooks }, 'Übersicht');
    const before = state();
    clickAction('Kochen');
    expect(screen.getByText(`Rezept für „Kochen ${slot}“`)).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it('focuses the cooking plan when both slots are occupied, without replacing either recipe', () => {
    renderApp({ cooks: [cook(1, 'm1', 'Linsen'), cook(2, 'm2', 'Gulasch')] }, 'Übersicht');
    const before = state();
    expect(actions().getByText('Wochenplan ansehen')).toBeTruthy();
    clickAction('Kochen');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Kochen diese Woche' }));
    expect(screen.queryByText(/Rezept für „Kochen/)).toBeNull();
    expect(state()).toEqual(before);
  });

  it('does not invoke any workflow while dashboard actions are disabled', () => {
    const onAction = vi.fn();
    render(<QuickActions disabled onScanReceipt={onAction} onAddStock={onAction} onCook={onAction}/>);
    for (const button of actions().getAllByRole('button')) {
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
    }
    expect(onAction).not.toHaveBeenCalled();
  });

  it('can disable receipt capture independently of inventory and cooking', () => {
    const onAction = vi.fn();
    render(<QuickActions receiptDisabled onScanReceipt={onAction} onAddStock={onAction} onCook={onAction}/>);
    expect(actions().getByRole('button', { name: 'Kassenbon scannen' }).disabled).toBe(true);
    expect(actions().getByRole('button', { name: 'Einlagern' }).disabled).toBe(false);
    expect(actions().getByRole('button', { name: 'Kochen' }).disabled).toBe(false);
    clickAction('Kassenbon scannen');
    expect(onAction).not.toHaveBeenCalled();
  });
});
