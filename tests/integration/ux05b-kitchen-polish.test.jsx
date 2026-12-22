import { expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { KitchenLayoutView } from '../../src/features/inventory/KitchenLayoutView.jsx';

const layout = { id: 'layout:a', walls: [{ id: 'wall:a', name: 'Fictional wall', width: 20, height: 10,
  furniture: [{ id: 'item:a', name: 'Dark cabinet', type: 'upper-cabinet', color: '#000000',
    x: 0, y: 0, width: 4, height: 3, locationId: null }] }] };

test('keeps named editor actions and a readable furniture label with a custom dark color', () => {
  const { container } = render(<KitchenLayoutView layout={layout} isPreview={false} onApplyLayout={vi.fn()}/>);
  expect(container.querySelector('.kitchen-elevation text').getAttribute('fill')).toBe('#FFFFFF');
  fireEvent.click(screen.getByRole('button', { name: 'Küchenlayout bearbeiten' }));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Küchenlayout bearbeiten' }));
  expect(screen.getByRole('button', { name: 'Wand bearbeiten' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Wand entfernen' })).toBeTruthy();
  expect(container.querySelector('.kitchen-editor-body')).toBeTruthy();
  expect(container.querySelector('.kitchen-gesture-furniture text').getAttribute('fill')).toBe('#FFFFFF');
  fireEvent.click(screen.getByRole('button', { name: 'Fictional wall – Dark cabinet bearbeiten' }));
  expect(screen.getByText('Position und Maße manuell eingeben').closest('details').open).toBe(false);
});


test('a delayed confirmation from a cancelled editor does not discard a newer draft', async () => {
  const onApplyLayout = vi.fn().mockResolvedValue(false);
  render(<KitchenLayoutView layout={layout} isPreview={false} persistent onApplyLayout={onApplyLayout}/>);
  const button = name => screen.getByRole('button', { name, exact: true });
  fireEvent.click(button('Küchenlayout bearbeiten'));
  fireEvent.click(button('Küchenlayout speichern'));
  await screen.findByText(/Dein Entwurf bleibt erhalten/);
  const confirmOldSave = onApplyLayout.mock.calls[0][2];
  fireEvent.click(button('Abbrechen'));
  fireEvent.click(button('Küchenlayout bearbeiten'));
  fireEvent.click(button('Wand hinzufügen'));
  const name = screen.getByLabelText('Name');
  fireEvent.change(name, { target: { value: 'New unsaved wall' } });
  act(() => confirmOldSave());
  expect(screen.getByRole('heading', { name: 'Küchenlayout bearbeiten' })).toBeTruthy();
  expect(screen.getByLabelText('Name').value).toBe('New unsaved wall');
});
