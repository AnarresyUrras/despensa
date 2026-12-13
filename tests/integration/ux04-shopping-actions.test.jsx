import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { renderApp, click, state } from '../helpers.jsx';
import { ShoppingRowMenu } from '../../src/features/shopping/ShoppingRowMenu.jsx';

const item = { id: 'a', name: 'Fictional rice', qty: 1, done: false };
const actionName = item.name + ' Aktionen';

function openMenu(props = {}) {
  const onEdit = vi.fn();
  const onRemove = vi.fn();
  const options = { item, canEdit: true, disabled: false, onEdit, onRemove, ...props };
  const view = render(<ShoppingRowMenu {...options}/>);
  return { ...view, options, onEdit, onRemove, trigger: screen.getByRole('button', { name: actionName }) };
}

describe('UX-04 quantity and contextual actions', () => {
  it('shows the actual quantity and prevents decrement below one', () => {
    renderApp({ shopping: [item] }, 'Einkaufsliste');
    const group = screen.getByRole('group', { name: item.name + ' Menge' });
    const less = within(group).getByRole('button', { name: item.name + ' Menge verringern' });
    const more = within(group).getByRole('button', { name: item.name + ' Menge erhöhen' });
    expect(less.disabled).toBe(true);
    expect(within(group).getByText('1')).toBeTruthy();
    click(more);
    expect(within(group).getByText('2')).toBeTruthy();
    expect(state().shopping[0].qty).toBe(2);
    click(less);
    expect(less.disabled).toBe(true);
    expect(state().shopping[0].qty).toBe(1);
  });

  it('closes on Escape and returns keyboard focus without invoking actions', () => {
    const { trigger, onEdit, onRemove } = openMenu();
    expect(screen.queryByTitle('Bearbeiten')).toBeNull();
    click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const edit = screen.getByRole('button', { name: item.name + ' bearbeiten' });
    edit.focus();
    fireEvent.keyDown(edit, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(onEdit).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('closes on outside pointer interaction', () => {
    const { trigger } = openMenu();
    click(trigger);
    fireEvent.pointerDown(document.body);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('hides editing for automatic items and preserves the removal callback', () => {
    const { trigger, onRemove, onEdit } = openMenu({ item: { ...item, auto: true }, canEdit: false });
    click(trigger);
    expect(screen.queryByTitle('Bearbeiten')).toBeNull();
    const remove = screen.getByRole('button', { name: item.name + ' entfernen' });
    expect(remove.textContent).toContain('Ausblenden');
    click(remove);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onEdit).not.toHaveBeenCalled();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes an open disclosure when operations become blocked', () => {
    const { trigger, rerender, options, onRemove } = openMenu();
    click(trigger);
    rerender(<ShoppingRowMenu {...options} disabled/>);
    expect(trigger.disabled).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTitle('Löschen')).toBeNull();
    rerender(<ShoppingRowMenu {...options}/>);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(onRemove).not.toHaveBeenCalled();
  });
});
