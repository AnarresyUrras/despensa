import { describe, expect, test, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { click, goTab, renderApp, state, type } from '../helpers.jsx';

vi.mock('../../src/services/receipts/ocrService.js', () => ({
  recognizeReceipt: vi.fn(() => new Promise(() => {}))
}));

vi.mock('../../src/features/receipts/ReceiptCapture.jsx', () => ({
  ReceiptCapture: ({ onComplete, onClose }) => (
    <div role="dialog" aria-label="Kassenbon scannen">
      <button type="button" onClick={() => onComplete(
        new File(['receipt'], 'receipt-1.jpg', { type: 'image/jpeg' })
      )}>Foto übernehmen</button>
      <button type="button" onClick={onClose}>Abbrechen</button>
    </div>
  )
}));

function openCapture() {
  click(screen.getByRole('button', { name: 'Kassenbon scannen' }));
  return screen.getByRole('dialog', { name: 'Kassenbon scannen' });
}

describe('RECEIPT-01: receipt capture entry points', () => {
  test.each(['Übersicht', 'Einkaufsliste', 'Ausgaben'])('opens camera from %s', tab => {
    renderApp({}, tab);
    const dialog = openCapture();
    click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Kassenbon scannen' }).disabled).toBe(false);
  });

  test('dashboard receipt shortcut restores focus and does not write on cancel', () => {
    renderApp({}, 'Übersicht');
    const before = state();
    const trigger = screen.getByRole('button', { name: 'Kassenbon scannen' });
    click(within(openCapture()).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(state()).toEqual(before);
  });

  test('accepts one photo without modifying household data', () => {
    renderApp({}, 'Einkaufsliste');
    const before = state();
    click(within(openCapture()).getByRole('button', { name: 'Foto übernehmen' }));
    const draft = screen.getByRole('dialog', { name: 'Kassenbon vorbereitet' });
    expect(within(draft).getByText('1 Foto aufgenommen.')).toBeTruthy();
    expect(within(draft).getByText(/Noch kein Einkauf gespeichert/)).toBeTruthy();
    expect(state()).toEqual(before);
    expect(screen.getByRole('button', { name: 'Ausgaben' }).disabled).toBe(true);
    click(within(draft).getByRole('button', { name: 'Foto verwerfen' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(state()).toEqual(before);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Kassenbon scannen' }));
    goTab('Ausgaben');
    expect(openCapture()).toBeTruthy();
  });

  test('shopping receipt cancellation preserves the search and unsaved add draft', () => {
    renderApp({ shopping: [{ id: 'test-oats', name: 'Test oats', qty: 1, done: false }] }, 'Einkaufsliste');
    const search = screen.getByRole('searchbox', { name: 'Liste durchsuchen' });
    const add = screen.getByLabelText('Produkt hinzufügen');
    type(search, 'oats');
    type(add, 'Test tea');
    const before = state();
    click(within(openCapture()).getByRole('button', { name: 'Abbrechen' }));
    expect(search.value).toBe('oats');
    expect(add.value).toBe('Test tea');
    expect(state()).toEqual(before);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Kassenbon scannen' }));
  });

  test('canceling camera capture does not mutate household data', () => {
    renderApp({}, 'Ausgaben');
    const before = state();
    click(within(openCapture()).getByRole('button', { name: 'Abbrechen' }));
    expect(state()).toEqual(before);
  });
});
