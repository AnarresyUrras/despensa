import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ReceiptPreparation } from '../../src/features/receipts/ReceiptPreparation.jsx';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

vi.mock('../../src/services/receipts/ocrService.js', () => ({ recognizeReceipt: vi.fn() }));
vi.mock('../../src/features/receipts/ReceiptReview.jsx', () => ({ ReceiptReview: () => <p>Review draft</p> }));
const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const result = { text: 'REWE\nBROT 1,49\nSUMME 1,49', confidence: 36 };
const report = { status: 'success', totalMs: 4800, passCount: 1, confidence: 36, selectedMode: '6', stages: [] };
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

function clipboard(writeText) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: writeText ? { writeText } : undefined });
}
function mount() {
  recognizeReceipt.mockImplementation(async (_photo, options) => {
    options.onDiagnostics?.({ ...report, strategy: options.strategy });
    return result;
  });
  return render(<ReceiptPreparation photo={photo} onClose={vi.fn()} onRetake={vi.fn()}/>);
}
const openAdvanced = () => { const summary = screen.getByText('Erweiterte OCR-Werkzeuge'); if (!summary.parentElement.open) fireEvent.click(summary); };
const diagnosis = () => { openAdvanced(); return within(screen.getByRole('region', { name: 'OCR-Diagnose' })); };

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

describe('receipt report sharing', () => {
  it('shows compact diagnostic metrics with the technical JSON closed by default', async () => {
    mount();
    await screen.findByText('Review draft');
    expect(screen.getByText('Erweiterte OCR-Werkzeuge').parentElement.open).toBe(false);
    expect(diagnosis().getByText(/4800 ms/)).toBeTruthy();
    expect(diagnosis().getByText(/36 %/)).toBeTruthy();
    expect(diagnosis().getByText(/Positionen: 1/)).toBeTruthy();
    expect(diagnosis().getByText(/1,49/)).toBeTruthy();
    const summary = diagnosis().getByText('JSON anzeigen');
    expect(summary.closest('details').open).toBe(false);
    fireEvent.click(summary);
    expect(summary.closest('details').open).toBe(true);
  });

  it('copies the exact diagnostic JSON without reopening the technical panel', async () => {
    const write = vi.fn(async () => {});
    clipboard(write);
    mount();
    await screen.findByText('Review draft');
    fireEvent.click(diagnosis().getByRole('button', { name: 'Diagnose kopieren' }));
    await diagnosis().findByText('In Zwischenablage kopiert.');
    expect(write).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ ...report, strategy: 'adaptive' }, null, 2));
    expect(diagnosis().getByText('JSON anzeigen').closest('details').open).toBe(false);
  });

  it('provides selectable JSON when clipboard access fails', async () => {
    clipboard(vi.fn(async () => { throw new Error('Denied'); }));
    mount();
    await screen.findByText('Review draft');
    fireEvent.click(diagnosis().getByRole('button', { name: 'Diagnose kopieren' }));
    const field = await diagnosis().findByRole('textbox', { name: 'JSON zum manuellen Kopieren' });
    expect(field.readOnly).toBe(true);
    expect(JSON.parse(field.value)).toEqual({ ...report, strategy: 'adaptive' });
    expect(diagnosis().queryByText('In Zwischenablage kopiert.')).toBeNull();
  });

  it('shows per-run summaries and copies each strategy separately without replacing the draft', async () => {
    const write = vi.fn(async () => {});
    clipboard(write);
    mount();
    await screen.findByText('Review draft');
    openAdvanced();
    fireEvent.click(screen.getByRole('button', { name: 'Wiederholbarkeit testen' }));
    await screen.findByText('Schneller Benchmark');
    fireEvent.click(screen.getByRole('button', { name: 'Erweiterten OCR-Benchmark starten' }));
    await screen.findByText('Erweiterter Benchmark');
    for (const [label, strategy] of [['Schneller Benchmark', 'fast'], ['Erweiterter Benchmark', 'advanced']]) {
      const section = within(screen.getByRole('region', { name: label }));
      expect(section.getByText('3/3 erfolgreiche Läufe')).toBeTruthy();
      expect(section.getAllByText(/Positionen: 1/)).toHaveLength(3);
      expect(section.getByText('JSON anzeigen').closest('details').open).toBe(false);
      fireEvent.click(section.getByRole('button', { name: 'Benchmark kopieren' }));
      await section.findByText('In Zwischenablage kopiert.');
      const copied = JSON.parse(write.mock.calls.at(-1)[0]);
      expect(copied.strategy).toBe(strategy);
      expect(copied.runs).toHaveLength(3);
      expect(copied.timing.medianMs).toBe(4800);
      expect(write.mock.calls.at(-1)[0]).toBe(section.getByText('JSON anzeigen').closest('details').querySelector('pre').textContent);
    }
    expect(screen.getByText('Review draft')).toBeTruthy();
    expect(recognizeReceipt).toHaveBeenCalledTimes(7);
  });

  it('shows error diagnostics with a manual copy fallback when no clipboard API exists', async () => {
    clipboard(null);
    recognizeReceipt.mockImplementationOnce(async (_photo, options) => {
      options.onDiagnostics?.({ ...report, status: 'error', errorCode: 'OCR_READ', confidence: null });
      throw Object.assign(new Error('Failure'), { code: 'OCR_READ' });
    });
    mount();
    await screen.findByRole('alert');
    expect(diagnosis().getByText('Fehlercode: OCR_READ')).toBeTruthy();
    fireEvent.click(diagnosis().getByRole('button', { name: 'Diagnose kopieren' }));
    expect(await diagnosis().findByRole('textbox', { name: 'JSON zum manuellen Kopieren' })).toBeTruthy();
  });
});
