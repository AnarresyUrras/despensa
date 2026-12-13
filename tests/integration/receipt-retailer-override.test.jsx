import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { parseReceiptOcr } from '../../src/domain/receipts/receiptOcrSelection.js';
import { ReceiptReview } from '../../src/features/receipts/ReceiptReview.jsx';

const ocrResult = { text: 'UNKNOWN\nBROT 1,50 x 2 3,00 A\nZu zahlen 3,00' };
const open = (props = {}) => render(<ReceiptReview receipt={parseReceiptOcr(ocrResult)} ocrResult={ocrResult}
  catalog={[]} locations={[]} {...props}/>);
const select = () => fireEvent.change(screen.getByLabelText('Kassenbon-Format'), { target: { value: 'LIDL' } });
const reparse = () => fireEvent.click(screen.getByRole('button', { name: 'Text neu auswerten' }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('manual receipt parser review', () => {
  it('reuses recognized text and does not submit a purchase', () => {
    const onConfirm = vi.fn();
    open({ onConfirm });
    select(); reparse();
    expect(screen.getByLabelText('Supermarkt').value).toBe('LIDL');
    expect(screen.getByLabelText('Menge').value).toBe('2');
    expect(screen.getByLabelText('Bezeichnung').value).toBe('BROT');
    expect(onConfirm).not.toHaveBeenCalled();
  });
  it('preserves edits when the user declines replacing the draft', () => {
    open();
    const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.change(screen.getByLabelText('Supermarkt'), { target: { value: 'My store' } });
    select(); reparse();
    expect(confirmation).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('Supermarkt').value).toBe('My store');
    confirmation.mockReturnValue(true);
    reparse();
    expect(screen.getByLabelText('Supermarkt').value).toBe('LIDL');
  });
  it('disables re-parsing when a purchase operation has already started', () => {
    open({ canReparse: false });
    expect(screen.getByRole('button', { name: 'Text neu auswerten' }).disabled).toBe(true);
  });
  it('requires explicit acceptance of a payment suggestion and keeps edited fields', () => {
    const text = 'REWE\nBROT 6,42 B\n.. EUR 6,42 4\n5 A Da SUMM! ( ;\nGeg. VISA E 6, 42';
    const receipt = parseReceiptOcr({ text });
    render(<ReceiptReview receipt={receipt} catalog={[]} locations={[]}/>);
    expect(screen.getByLabelText('Kassenbonsumme (€)').value).toBe('');
    fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Vollkornbrot' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zahlungsbetrag übernehmen' }));
    expect(screen.getByLabelText('Kassenbonsumme (€)').value).toBe('6,42');
    expect(screen.getByLabelText('Bezeichnung').value).toBe('Vollkornbrot');
  });
});
