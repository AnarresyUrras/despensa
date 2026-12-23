import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReceiptPreparation } from '../../src/features/receipts/ReceiptPreparation.jsx';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

vi.mock('../../src/services/receipts/ocrService.js', () => ({ recognizeReceipt: vi.fn() }));
vi.mock('../../src/features/receipts/ReceiptReview.jsx', () => ({ ReceiptReview: () => <p>Review draft</p> }));
const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const diagnostic = { status: 'success', totalMs: 234, passCount: 1, selectedMode: '6', stages: [] };
const mount = () => render(<ReceiptPreparation photo={photo} onClose={vi.fn()} onRetake={vi.fn()}/>);

afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('receipt OCR diagnostics in review', () => {
  it('shows local timing data after a readable result', async () => {
    recognizeReceipt.mockImplementationOnce(async (_photo, options) => {
      options.onDiagnostics?.(diagnostic);
      return { text: 'BROT 1,49', confidence: 95 };
    });
    mount();
    await screen.findByText('Review draft');
    fireEvent.click(screen.getByText('Erweiterte OCR-Werkzeuge'));
    fireEvent.click(screen.getByText('JSON anzeigen'));
    expect(screen.getByText(/"totalMs": 234/)).toBeTruthy();
  });

  it('shows diagnostics on failure and clears them for a retry', async () => {
    recognizeReceipt.mockImplementationOnce(async (_photo, options) => {
      options.onDiagnostics?.({ ...diagnostic, status: 'error', errorCode: 'OCR_READ' });
      throw Object.assign(new Error('failure'), { code: 'OCR_READ' });
    }).mockImplementationOnce(() => new Promise(() => {}));
    mount();
    await screen.findByRole('alert');
    expect(screen.getByText('OCR-Diagnose')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(screen.queryByText('OCR-Diagnose')).toBeNull();
  });

  it('ignores a report from an obsolete attempt', async () => {
    recognizeReceipt.mockRejectedValueOnce(new Error('failure')).mockImplementationOnce(() => new Promise(() => {}));
    mount();
    await screen.findByRole('alert');
    const old = recognizeReceipt.mock.calls[0][1];
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await act(async () => { old.onDiagnostics?.(diagnostic); });
    expect(old.signal.aborted).toBe(true);
    expect(screen.queryByText('OCR-Diagnose')).toBeNull();
  });
});
