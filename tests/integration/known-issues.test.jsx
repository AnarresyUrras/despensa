/**
 * Bekannte Probleme (siehe docs/CODE_REVIEW.md).
 *
 * `test.fails` ist GRÜN, solange das Problem besteht, und wird ROT, sobald es behoben ist.
 * Dann einfach `.fails` entfernen – der Test wird zum normalen Regressionstest.
 */
import { describe, test, expect, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { renderApp, state, click, type, goTab } from '../helpers.jsx';
import App from '../../src/App.jsx';

const lowStock = {
  stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 0, opened: 0, min: 2, unit: 'Packungen' }]
};

describe('bekannte Probleme', () => {
  test('M2a: automatische Einträge erscheinen sofort beim Laden (nicht erst nach der ersten Aktion)', () => {
    renderApp(lowStock, 'Einkaufsliste');
    expect(screen.getByText(/Reis/)).toBeTruthy();
  });

  test('M2b: ein automatischer Eintrag lässt sich löschen (oder der Button ist ausgeblendet)', () => {
    renderApp(lowStock, 'Einkaufsliste');
    type(screen.getByPlaceholderText('Produkt hinzufügen…'), 'Milch');
    click(screen.getByText('Hinzufügen')); // erzeugt den Auto-Eintrag
    const row = screen.getByText(/Reis/).closest('.item-row');
    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
    const trash = row.querySelector('[title="Löschen"]');

    // Erwartung (derzeit verletzt): entweder kein Löschen-Button …
    expect(trash).not.toBeNull();
    // … oder Löschen wirkt dauerhaft
    click(trash);
    type(screen.getByPlaceholderText('Produkt hinzufügen…'), 'Brot');
    click(screen.getByText('Hinzufügen'));
    expect(state().shopping.some(x => x.id === 'auto:s1')).toBe(false);
  });
});


describe('BUG-01: Initial shopping requirements', () => {
  test('includes planned recipe requirements and minimum stock at startup', () => {
    renderApp({
      ...lowStock,
      freezerMeals: [{
        id: 'm1',
        name: 'Fictional recipe',
        portions: 2,
        ingredients: [{
          stockId: 's1',
          name: 'Reis',
          qty: 3
        }]
      }],
      cooks: [{
        id: 'cook:1',
        slot: 1,
        mealId: 'm1'
      }]
    }, 'Einkaufsliste');

    expect(state().shopping.find(
      item => item.id === 'auto:s1'
    )).toMatchObject({
      qty: 5,
      auto: true,
      done: false,
      stockId: 's1'
    });

    expect(screen.getByText('5\u00d7 Reis')).toBeTruthy();
  });

  test('preserves manual entries and avoids duplicates after reload', () => {
    const manual = {
      id: 'manual-1',
      name: 'Milch',
      qty: 1,
      done: false
    };

    const { unmount } = renderApp({
      ...lowStock,
      shopping: [manual]
    }, 'Einkaufsliste');

    expect(state().shopping).toHaveLength(2);

    unmount();

    render(<App />);
    goTab('Einkaufsliste');

    expect(state().shopping).toHaveLength(2);

    expect(state().shopping.find(
      item => item.id === manual.id
    )).toEqual(manual);

    expect(state().shopping.filter(
      item => item.id === 'auto:s1'
    )).toHaveLength(1);
  });

  test('does not reopen completed automatic entries during initialization', () => {
    const completed = {
      id: 'auto:s1',
      name: 'Reis',
      qty: 2,
      stockId: 's1',
      auto: true,
      done: true
    };

    renderApp({
      ...lowStock,
      shopping: [completed]
    }, 'Einkaufsliste');

    expect(state().shopping).toHaveLength(2);

    expect(state().shopping).toContainEqual({
      ...completed,
      id: 'bought:legacy:auto:s1',
      requirementId: 'auto:s1'
    });

    expect(state().shopping.find(
      item => item.id === 'auto:s1'
    )).toMatchObject({ done: false, qty: 2 });
    expect(state().stock[0].closed).toBe(0);
  });
});


describe('BUG-01: Shopping dismissal persistence', () => {
  test('keeps a dismissed automatic item hidden after reload', () => {
    const { unmount } = renderApp(lowStock, 'Einkaufsliste');

    const row = screen.getByText('2\u00d7 Reis').closest('.item-row');
    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
    click(row.querySelector('[title="L\u00f6schen"]'));

    expect(state().shopping.some(
      x => x.id === 'auto:s1'
    )).toBe(false);

    expect(state().shopping.some(
      x => x.id === 'dismiss:auto:s1'
    )).toBe(true);

    unmount();

    render(<App />);
    goTab('Einkaufsliste');

    expect(screen.queryByText('2\u00d7 Reis')).toBeNull();

    expect(screen.getByText(
      'Ausgeblendete Produkte (1)'
    )).toBeTruthy();
  });

  test('restores an automatic item through the shopping interface', () => {
    renderApp(lowStock, 'Einkaufsliste');

    const row = screen.getByText('2\u00d7 Reis').closest('.item-row');
    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
    click(row.querySelector('[title="L\u00f6schen"]'));

    click(screen.getByText('Ausgeblendete Produkte (1)'));

    click(screen.getByRole('button', {
      name: 'Reis wiederherstellen'
    }));

    expect(screen.getByText('2\u00d7 Reis')).toBeTruthy();

    expect(state().shopping).toHaveLength(1);

    expect(state().shopping[0]).toMatchObject({
      id: 'auto:s1',
      qty: 2,
      done: false
    });

    expect(state().stock[0].closed).toBe(0);
  });
});


describe('BUG-01: Shopping checks and purchase separation', () => {
  test('preserves an automatic check after reload and unrelated changes', () => {
    const { unmount } = renderApp(lowStock, 'Einkaufsliste');

    const row = screen.getByText('2\u00d7 Reis').closest('.item-row');

    click(row.querySelector('.check'));

    type(screen.getByPlaceholderText('Produkt hinzuf\u00fcgen\u2026'), 'Milk');
    click(screen.getByText('Hinzuf\u00fcgen'));

    unmount();

    render(<App />);
    goTab('Einkaufsliste');

    const reloaded = screen.getByText('2\u00d7 Reis').closest('.item-row');

    expect(reloaded.classList.contains('completed')).toBe(true);
    expect(state().stock[0].closed).toBe(0);

    click(reloaded.querySelector('.check'));

    expect(state().shopping.some(
      x => x.checkedFor === 'auto:s1'
    )).toBe(false);

    expect(state().stock[0].closed).toBe(0);
  });

  test('clearing checked automatic items does not immediately reopen them', () => {
    renderApp(lowStock, 'Einkaufsliste');

    const row = screen.getByText('2\u00d7 Reis').closest('.item-row');

    click(row.querySelector('.check'));
    click(screen.getByText(/Erledigtes aufr\u00e4umen/));

    expect(screen.queryByText('2\u00d7 Reis')).toBeNull();

    expect(state().shopping.some(
      x => x.dismissalFor === 'auto:s1'
    )).toBe(true);

    expect(state().shopping.some(
      x => x.checkedFor === 'auto:s1'
    )).toBe(false);

    expect(state().stock[0].closed).toBe(0);
  });
});


describe('BUG-01: Live dismissal expiration', () => {
  test('restores an expired requirement and permits purchase without reload', () => {
    vi.useFakeTimers();

    const initial = Date.parse('2026-01-01T10:00:00Z');

    vi.setSystemTime(initial);

    let cleanup;

    try {
      const { unmount } = renderApp({
        ...lowStock,
        shopping: [{
          id: 'dismiss:auto:s1',
          dismissalFor: 'auto:s1',
          dismissedUntil: initial + 1000,
          name: 'Reis',
          qty: 1,
          auto: true,
          done: false
        }]
      }, 'Einkaufsliste');

      cleanup = unmount;

      expect(screen.queryByText('2\u00d7 Reis')).toBeNull();

      const before = structuredClone(state());

      act(() => vi.advanceTimersByTime(999));

      expect(screen.queryByText('2\u00d7 Reis')).toBeNull();

      act(() => vi.advanceTimersByTime(1));

      expect(screen.getByText('2\u00d7 Reis')).toBeTruthy();

      expect(screen.queryByText(
        'Ausgeblendete Produkte (1)'
      )).toBeNull();

      // Expiration alone must not modify persisted data.
      expect(state()).toEqual(before);

      click(screen.getByRole('button', { name: 'Kauf erfassen' }));
    type(screen.getByLabelText(/Gekaufte Einheiten/), '2');
    click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));

      expect(state().stock[0].closed).toBe(2);

      expect(state().shopping.some(
        item => item.dismissalFor === 'auto:s1'
      )).toBe(false);

      expect(state().freezerLog.filter(
        item => item.scope === 'stock'
      )).toHaveLength(1);
    } finally {
      cleanup?.();
      vi.useRealTimers();
    }
  });
});
