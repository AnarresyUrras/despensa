import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { ReceiptReview } from '../../src/features/receipts/ReceiptReview.jsx';

const catalog = [{ id: 'milk', name: 'Milch', defaultLocation: 'Kühlschrank' }];
const receipt = parseReceipt('REWE\n12.12.2026\nMILCH 1,49\nBROT 2,00\nSUMME 3,49');
const open = () => render(<ReceiptReview receipt={receipt} catalog={catalog} locations={[{ id: 'fridge', name: 'Kühlschrank' }, { id: 'pantry', name: 'Schrank 1' }]}/>);
const row = index => within(screen.getByRole('group', { name: `Position ${index}` }));
const change = (element, value) => fireEvent.change(element, { target: { value } });

afterEach(cleanup);

describe('receipt review UI', () => {
  it('shows parsed data and lets the user correct missing quantities and dates', () => {
    open();
    expect(screen.getByLabelText('Supermarkt').value).toBe('REWE');
    expect(row(1).getByLabelText('Zuordnung').value).toBe('milk');
    expect(row(1).getByLabelText('Menge').value).toBe('');
    change(row(1).getByLabelText('Menge'), '2');
    expect(row(1).getByLabelText('Menge').value).toBe('2');
    change(screen.getByLabelText('Datum'), '2026-12-11');
    expect(screen.getByLabelText('Datum').value).toBe('2026-12-11');
  });
  it('allows new products and expense-only lines without changing receipt totals', () => {
    open();
    change(row(2).getByLabelText('Zuordnung'), 'new');
    change(row(2).getByLabelText('Lagerort'), 'pantry');
    expect(row(2).getByLabelText('Lagerort').value).toBe('pantry');
    change(row(2).getByLabelText('Zuordnung'), 'expense');
    expect(row(2).queryByLabelText('Menge')).toBeNull();
    expect(screen.getByText('Kassenbonsumme stimmt überein.')).toBeTruthy();
  });
  it('reports a discrepancy and clears it after correcting the amount', () => {
    open();
    change(row(1).getByLabelText('Betrag (€)'), '1,50');
    expect(screen.getByRole('alert').textContent).toContain('-0,01 €');
    change(row(1).getByLabelText('Betrag (€)'), '1,49');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('allows removal of misread lines and addition of missing lines', () => {
    open();
    fireEvent.click(row(2).getByRole('button', { name: 'Position entfernen' }));
    expect(screen.queryByRole('group', { name: 'Position 2' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Position hinzufügen' }));
    change(row(2).getByLabelText('Betrag (€)'), '2,00');
    expect(screen.getByText('Kassenbonsumme stimmt überein.')).toBeTruthy();
  });
});
