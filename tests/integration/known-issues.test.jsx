/**
 * Bekannte Probleme (siehe docs/CODE_REVIEW.md).
 *
 * `test.fails` ist GRÜN, solange das Problem besteht, und wird ROT, sobald es behoben ist.
 * Dann einfach `.fails` entfernen – der Test wird zum normalen Regressionstest.
 */
import { describe, test, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, state, click, type } from '../helpers.jsx';

const lowStock = {
  stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 0, opened: 0, min: 2, unit: 'Packungen' }]
};

describe('bekannte Probleme', () => {
  test.fails('M2a: automatische Einträge erscheinen sofort beim Laden (nicht erst nach der ersten Aktion)', () => {
    renderApp(lowStock, 'Einkaufsliste');
    expect(screen.getByText(/Reis/)).toBeTruthy();
  });

  test.fails('M2b: ein automatischer Eintrag lässt sich löschen (oder der Button ist ausgeblendet)', () => {
    renderApp(lowStock, 'Einkaufsliste');
    type(screen.getByPlaceholderText('Produkt hinzufügen…'), 'Milch');
    click(screen.getByText('Hinzufügen')); // erzeugt den Auto-Eintrag
    const row = screen.getByText(/Reis/).closest('.item-row');
    const trash = row.querySelector('[title="Löschen"]');

    // Erwartung (derzeit verletzt): entweder kein Löschen-Button …
    if (!trash) return;
    // … oder Löschen wirkt dauerhaft
    click(trash);
    type(screen.getByPlaceholderText('Produkt hinzufügen…'), 'Brot');
    click(screen.getByText('Hinzufügen'));
    expect(state().shopping.some(x => x.id === 'auto:s1')).toBe(false);
  });
});
