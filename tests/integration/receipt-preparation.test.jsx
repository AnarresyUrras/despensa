import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReceiptScanSession } from '../../src/features/receipts/ReceiptScanSession.jsx';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

vi.mock('../../src/services/receipts/ocrService.js', () => ({ recognizeReceipt: vi.fn() }));
vi.mock('../../src/features/receipts/ReceiptCapture.jsx', () => ({
  ReceiptCapture: ({ onComplete, onClose }) => (
    <div role="dialog" aria-label="Kassenbon scannen">
      <button type="button" onClick={() => onComplete(new File(['original'], 'receipt.jpg', { type: 'image/jpeg' }))}>Foto übernehmen</button>
      <button type="button" onClick={onClose}>Abbrechen</button>
    </div>
  )
}));

const click = name => fireEvent.click(screen.getByRole('button', { name }));
const result = { text: 'MILCH 1,49', confidence: 90 };

function openDraft() {
  const view = render(<ReceiptScanSession onClose={vi.fn()}/>);
  click('Foto übernehmen');
  return view;
}

beforeEach(() => {
  recognizeReceipt.mockReset();
  recognizeReceipt.mockResolvedValue(result);
});
afterEach(cleanup);

describe('receipt OCR prototype', () => {
  it('recognizes the original photo automatically without image editing controls', async () => {
    openDraft();
    expect(await screen.findByText(result.text)).toBeTruthy();
    const [photo, options] = recognizeReceipt.mock.calls[0];
    expect(photo.name).toBe('receipt.jpg');
    expect(photo.type).toBe('image/jpeg');
    expect(options.signal.aborted).toBe(false);
    expect(screen.queryByRole('button', { name: /drehen|Kontrast|aufbereiten/i })).toBeNull();
    expect(screen.getByText('Noch kein Einkauf gespeichert.')).toBeTruthy();
  });

  it('retries recognition on the same original after an error', async () => {
    recognizeReceipt.mockRejectedValueOnce(new Error('OCR failed'));
    openDraft();
    expect(await screen.findByRole('alert')).toBeTruthy();
    click('Erneut versuchen');
    expect(await screen.findByText(result.text)).toBeTruthy();
    expect(recognizeReceipt.mock.calls[1][0]).toBe(recognizeReceipt.mock.calls[0][0]);
  });

  it('aborts the old recognition when retaking and ignores its late result', async () => {
    let resolve;
    recognizeReceipt.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    openDraft();
    const [oldPhoto, oldOptions] = recognizeReceipt.mock.calls[0];
    click('Foto neu aufnehmen');
    expect(oldOptions.signal.aborted).toBe(true);
    click('Foto übernehmen');
    expect(await screen.findByText(result.text)).toBeTruthy();
    expect(recognizeReceipt.mock.calls[1][0]).not.toBe(oldPhoto);
    await act(async () => { resolve({ text: 'STALE', confidence: 100 }); });
    expect(screen.queryByText('STALE')).toBeNull();
  });

  it('aborts recognition when the receipt session unmounts', () => {
    recognizeReceipt.mockImplementationOnce(() => new Promise(() => {}));
    const { unmount } = openDraft();
    const [, options] = recognizeReceipt.mock.calls[0];
    expect(screen.getByRole('status')).toBeTruthy();
    unmount();
    expect(options.signal.aborted).toBe(true);
  });
});
