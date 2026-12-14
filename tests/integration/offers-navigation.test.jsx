import { describe, test, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, state, click, type, goTab, fixture } from '../helpers.jsx';

describe('Offers navigation characterization (ARCH-04)', () => {
  test('preserves unsaved price input and expanded history while resetting search on navigation', () => {
    renderApp({}, 'Angebote');
    click(screen.getByRole('button', { name: 'Preis erfassen: Rewe' }));
    type(screen.getByLabelText('Neuer Preis (€)'), '1,45');
    click(screen.getByText(/Preisverlauf \(0\)/));
    expect(screen.getByText(/Noch keine Preise gespeichert/)).toBeTruthy();
    type(screen.getByPlaceholderText('Produkt suchen…'), 'Reis');
    goTab('Ausgaben');
    goTab('Angebote');
    expect(screen.getByPlaceholderText('Produkt suchen…').value).toBe('');
    expect(screen.getByLabelText('Neuer Preis (€)').value).toBe('1,45');
    expect(screen.getByText(/Noch keine Preise gespeichert/)).toBeTruthy();
    expect(state().catalog[0].priceHistory).toEqual([]);
  });

  test('cancelling catalog deletion preserves the item and confirming removes only the selected product', () => {
    const product = fixture().catalog[0];
    renderApp({ catalog: [product, { ...product, id: 'c2', name: 'Nudeln' }] }, 'Angebote');
    click(screen.getByRole('button', { name: /^Reis/ }));
    const deleteButton = () => screen.getByRole('region', { name: 'Details: Reis' }).querySelector('[title="Löschen"]');
    const confirmDeletion = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirmDeletion);
    click(deleteButton());
    expect(confirmDeletion).toHaveBeenCalledWith('„Reis“ aus der Beobachtung entfernen?');
    expect(state().catalog.map(p => p.id)).toEqual(['c1', 'c2']);
    click(deleteButton());
    expect(state().catalog.map(p => p.id)).toEqual(['c2']);
    expect(state().stock[0]).toMatchObject({ id: 's1', closed: 2, opened: 1 });
  });
});
