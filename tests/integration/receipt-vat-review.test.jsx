import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReceiptReview } from '../../src/features/receipts/ReceiptReview.jsx';

const receipt = {
  retailer: 'NORMA', date: null, totalCents: null, taxTotalSuggestionCents: 700,
  items: [{ description: 'Reis', amountCents: 200, kind: 'product', quantity: null, unit: null }],
  rawText: 'NORMA\nFictional receipt'
};
const suggestion = () => screen.getByRole('button', { name: 'MwSt.-Vorschlag übernehmen' });
const total = () => screen.getByLabelText('Kassenbonsumme (€)');
const open = (props = {}) => render(<ReceiptReview receipt={receipt} catalog={[]} locations={[]} {...props}/>);
afterEach(cleanup);

describe('RECEIPT-02: VAT suggestion review', () => {
  it('shows a suggestion separately and only changes the total after explicit acceptance', () => {
    const onConfirm = vi.fn();
    open({ onConfirm });
    expect(total().value).toBe('');
    expect(screen.getByText(/7,00 €.*Steuerzeilen/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Bio Reis' } });
    fireEvent.click(suggestion());
    expect(total().value).toBe('7,00');
    expect(screen.getByLabelText('Bezeichnung').value).toBe('Bio Reis');
    expect(screen.getByLabelText('Datum').value).toBe('');
    expect(screen.getByLabelText('Betrag (€)').value).toBe('2,00');
    expect(screen.getByRole('button', { name: 'Einkauf bestätigen' }).disabled).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('preserves a manually entered total until the suggestion is accepted', () => {
    open();
    fireEvent.change(total(), { target: { value: '8,50' } });
    expect(total().value).toBe('8,50');
    expect(suggestion()).toBeTruthy();
    fireEvent.change(total(), { target: { value: '7,00' } });
    expect(screen.queryByRole('button', { name: 'MwSt.-Vorschlag übernehmen' })).toBeNull();
  });

  it('disables the suggestion during a locked review', () => {
    open({ locked: true });
    expect(suggestion().matches(':disabled')).toBe(true);
    expect(total().value).toBe('');
  });
});
