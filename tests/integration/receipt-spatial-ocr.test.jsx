import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';
import { ReceiptPreparation } from '../../src/features/receipts/ReceiptPreparation.jsx';

vi.mock('../../src/services/receipts/ocrService.js', () => ({ recognizeReceipt: vi.fn() }));
afterEach(cleanup);

const raw = 'LIDL\nBROT\nMILCH\n1,49 A\n2,00 A\nZu zahlen 3,49';
const spatialText = 'LIDL\nBROT 1,49 A\nMILCH 2,00 A\nZu zahlen 3,49';

describe('receipt spatial OCR review', () => {
  it('reviews the reconstructed items, preserves both texts and does not save automatically', async () => {
    recognizeReceipt.mockResolvedValue({ text: raw, spatialText, confidence: 90 });
    const onConfirm = vi.fn();
    const { container } = render(<ReceiptPreparation photo={new File(['fictional'], 'receipt.jpg')}
      onRetake={vi.fn()} onClose={vi.fn()} onConfirm={onConfirm}/>);
    const first = within(await screen.findByRole('group', { name: 'Position 1' }));
    const second = within(screen.getByRole('group', { name: 'Position 2' }));
    expect(first.getByLabelText('Bezeichnung').value).toBe('BROT');
    expect(first.getByLabelText('Betrag (€)').value).toBe('1,49');
    expect(second.getByLabelText('Bezeichnung').value).toBe('MILCH');
    expect(second.getByLabelText('Betrag (€)').value).toBe('2,00');
    expect(screen.getByText('Räumlich zugeordneter Text')).toBeTruthy();
    expect([...container.querySelectorAll('pre')].map(pre => pre.textContent)).toEqual([spatialText, raw]);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
