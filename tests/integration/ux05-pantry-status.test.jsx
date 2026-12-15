import { describe, expect, test } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { InventoryProductStatus } from '../../src/features/inventory/InventoryProductStatus.jsx';
import { fmtDate } from '../../src/utils/dates.js';
import { click, fixture, isoDay, renderExpandedInventoryApp as renderApp, state } from '../helpers.jsx';

const product = { closed: 2, opened: 1, min: 0 };

describe('UX-05: pantry product status', () => {
  test.each([
    [-2, 'danger', 'abgelaufen (2 T.)'],
    [0, 'danger', 'läuft heute ab'],
    [3, 'danger', 'noch 3 T.'],
    [4, 'warning', 'noch 4 T.'],
    [14, 'warning', 'noch 14 T.'],
    [15, 'neutral', '']
  ])('shows the existing expiry severity and date for offset %i', (offset, tone, warning) => {
    const expiry = isoDay(offset);
    render(<InventoryProductStatus product={{ ...product, expiry }}/>);
    const text = `MHD ${fmtDate(expiry)}${warning ? ` · ${warning}` : ''}`;
    const label = screen.getByText(text);
    expect(label.closest('.inventory-product-badge').classList.contains(`inventory-product-badge--${tone}`)).toBe(true);
  });

  test('does not show a warning for missing expiry, disabled minimum or stock at the minimum', () => {
    const { container, rerender } = render(<InventoryProductStatus product={product}/>);
    expect(container.querySelector('.inventory-product-status')).toBeNull();
    rerender(<InventoryProductStatus product={{ ...product, min: 3 }}/>);
    expect(container.querySelector('.inventory-product-status')).toBeNull();
  });

  test('keeps both warnings and updates the minimum after consumption in either display mode', () => {
    const stock = { ...fixture().stock[0], expiry: isoDay(0), min: 3 };
    renderApp({ stock: [stock] }, 'Vorrat');
    const card = () => within(screen.getByText('Reis', { selector: 'b.sc-name' }).closest('.stock-card'));
    expect(card().getByText(/läuft heute ab/)).toBeTruthy();
    expect(card().queryByText(/Unter Mindestbestand/)).toBeNull();
    click(card().getByRole('button', { name: 'Geschlossene Packung verbrauchen: Reis' }));
    expect(card().getByText('Unter Mindestbestand: 2 / 3')).toBeTruthy();
    click(screen.getByRole('button', { name: 'Karten' }));
    expect(card().getByText(/läuft heute ab/)).toBeTruthy();
    expect(card().getByText('Unter Mindestbestand: 2 / 3')).toBeTruthy();
    click(card().getByRole('button', { name: 'Geöffnete Packung verbrauchen: Reis' }));
    expect(card().getByText('Unter Mindestbestand: 1 / 3')).toBeTruthy();
    expect(state().stock[0]).toMatchObject({ closed: 1, opened: 0, expiry: stock.expiry, min: 3 });
  });
});
