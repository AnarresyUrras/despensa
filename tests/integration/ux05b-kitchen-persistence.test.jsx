import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import App from '../../src/App.jsx';
import { goTab, renderApp, state } from '../helpers.jsx';
import { KITCHEN_LAYOUT_ID } from '../../src/features/inventory/kitchenLayoutPersistence.js';

const button = name => screen.getByRole('button', { name, exact: true });
function openDraft() {
  fireEvent.click(button('Meine Küche'));
  fireEvent.click(button('Küchenlayout bearbeiten'));
  fireEvent.click(button('Wand hinzufügen'));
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
