import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ProductPriceHistory, SpendingPriceTrends } from '../../src/features/pricing/PriceAnalysis.jsx';
import { defaultTranslator, defaultFormatters } from '../../src/i18n/index.js';

const props = { t: defaultTranslator.t, formats: defaultFormatters, end: '2026-03-31' };
const retailer = { id: 'rewe', label: 'REWE' };
const row = { key: 'p', productId: 'rice', date: '2026-03-20', retailer, source: 'purchase', kind: 'regular',
  amountCents: 400, packSize: 500, packageCount: 2, packUnit: 'g', unit: 'kg', unitCents: 400, comparableQuantity: 1 };

describe('read-only price analysis UI', () => {
  test('renders paid, promotional and observed source with unit rate, and filters without stale retailer selection', () => {
    render(<ProductPriceHistory {...props} product={{ id: 'rice' }} observations={[
      row, { ...row, key: 'sale', kind: 'promotion', unitCents: 300, amountCents: 300 },
      { ...row, key: 'observation', source: 'catalog', retailer: { id: 'other', label: 'Local' },
        kind: 'observed', date: '2026-01-20', unitCents: 510 }
    ]}/>);
    const panel = screen.getByRole('region', { name: 'Erfasste Produktpreise' });
    fireEvent.click(within(panel).getByText('Erfasste Produktpreise'));
    expect(within(panel).getByText(/Bezahlt · Regulär/u)).toBeTruthy();
    expect(within(panel).getByText(/Angebot beim Kauf/u)).toBeTruthy();
    expect(within(panel).getByText(/4,00\s*€\/kg/u)).toBeTruthy();
    fireEvent.change(within(panel).getByLabelText('Markt'), { target: { value: 'other' } });
    expect(within(panel).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(within(panel).getByLabelText('Zeitraum'), { target: { value: '30' } });
    expect(within(panel).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.change(within(panel).getByLabelText('Preisquelle'), { target: { value: 'catalog' } });
    expect(within(panel).getByRole('status').textContent).toContain('Keine vergleichbaren Preise');
  });

  test('shows sample counts, distinct direction and no data when confirmation is unavailable', () => {
    const { rerender } = render(<SpendingPriceTrends {...props} products={[{ id: 'rice', name: 'Reis' }]} observations={[
      row, { ...row, key: 'old', date: '2026-02-20', amountCents: 200, unitCents: 200 }
    ]}/>);
    fireEvent.click(screen.getByText('Produktpreisentwicklung'));
    expect(screen.getByText('Reis')).toBeTruthy();
    expect(screen.getByText('+100%')).toBeTruthy();
    expect(screen.getByText(/1 → 1/u)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Preisänderung'), { target: { value: 'decrease' } });
    expect(screen.getByRole('status').textContent).toContain('Keine belegten Änderungen');
    rerender(<SpendingPriceTrends {...props} products={[]} observations={null}/>);
    expect(screen.getByRole('status').textContent).toContain('Bestätigte Preisdaten');
  });
});
