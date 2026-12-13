import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { ReceiptReview } from '../../src/features/receipts/ReceiptReview.jsx';

afterEach(cleanup);

const receipt = parseReceipt('NORMA\nDatum 09.11.2026\nBackwaren\n3 x 0,48 € 1,77 € A\nSumme 1,77 €');

describe('review of contradictory receipt quantities', () => {
  it('shows the recovered product and blocks confirmation until explicitly checked', () => {
    const onConfirm = vi.fn();
    render(<ReceiptReview receipt={receipt} catalog={[]} locations={[]} onConfirm={onConfirm}/>);
    expect(screen.getByLabelText('Bezeichnung').value).toBe('Backwaren');
    expect(screen.getByLabelText('Menge').value).toBe('3');
    expect(screen.getByLabelText('Betrag (€)').value).toBe('1,77');
    expect(screen.getByText(/Rechnerischer Einzelpreis: 0,59/)).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Einkauf bestätigen' });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Zuordnung'), { target: { value: 'expense' } });
    const checked = screen.getByLabelText('Position mit Original verglichen');
    fireEvent.click(checked);
    expect(confirm.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Brötchen' } });
    expect(checked.checked).toBe(false);
    expect(confirm.disabled).toBe(true);
    fireEvent.click(checked);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][0].items[0]).toMatchObject({ description: 'Brötchen', amountCents: 177 });
  });
});
