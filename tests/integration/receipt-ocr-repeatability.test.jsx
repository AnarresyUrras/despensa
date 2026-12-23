import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReceiptPreparation } from '../../src/features/receipts/ReceiptPreparation.jsx';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

vi.mock('../../src/services/receipts/ocrService.js', () => ({ recognizeReceipt: vi.fn() }));
vi.mock('../../src/features/receipts/ReceiptReview.jsx', () => ({ ReceiptReview: ({ receipt }) => <p>Review: {receipt.totalCents}</p> }));
const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const first = { text: 'REWE\nBROT 1,49\nSUMME 1,49', confidence: 95 };
const second = { text: 'REWE\nBROT 1,59\nSUMME 1,59', confidence: 90 };
const complete = (result = first) => async (_photo, options) => {
  options.onDiagnostics({ strategy: options.strategy, status: 'success', totalMs: 100, passCount: 1, stages: [] });
  return result;
};
const mount = () => render(<ReceiptPreparation photo={photo} onClose={vi.fn()} onRetake={vi.fn()} />);
const openAdvanced = () => { const summary = screen.getByText('Erweiterte OCR-Werkzeuge'); if (!summary.parentElement.open) fireEvent.click(summary); };
const start = () => { openAdvanced(); fireEvent.click(screen.getByRole('button', { name: 'Wiederholbarkeit testen' })); };

afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('receipt OCR benchmark in review', () => {
  it('compares three independent fast readings without replacing the original purchase draft', async () => {
    recognizeReceipt.mockImplementationOnce(complete()).mockImplementationOnce(complete(second)).mockImplementationOnce(complete()).mockImplementationOnce(complete());
    mount();
    await screen.findByText('Review: 149');
    start();
    await screen.findByText('3/3 erfolgreiche Läufe');
    expect(recognizeReceipt).toHaveBeenCalledTimes(4);
    expect(recognizeReceipt.mock.calls.every(([file]) => file === photo)).toBe(true);
    expect(screen.getByText('Review: 149')).toBeTruthy();
    expect(screen.queryByText('Review: 159')).toBeNull();
  });

  it('cancels the benchmark without discarding the original draft', async () => {
    let resolve;
    recognizeReceipt.mockImplementationOnce(complete()).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    mount();
    await screen.findByText('Review: 149');
    start();
    await waitFor(() => expect(recognizeReceipt).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Benchmark abbrechen' }));
    expect(recognizeReceipt.mock.calls[1][1].signal.aborted).toBe(true);
    await act(async () => resolve(second));
    await screen.findByText('Benchmark abgebrochen.');
    expect(recognizeReceipt).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Review: 149')).toBeTruthy();
  });

  it('aborts an in-progress benchmark on unmount', async () => {
    recognizeReceipt.mockImplementationOnce(complete()).mockImplementationOnce(() => new Promise(() => {}));
    const view = mount();
    await screen.findByText('Review: 149');
    start();
    await waitFor(() => expect(recognizeReceipt).toHaveBeenCalledTimes(2));
    view.unmount();
    expect(recognizeReceipt.mock.calls[1][1].signal.aborted).toBe(true);
  });
});

describe('receipt OCR strategy comparison', () => {
  it('starts with adaptive OCR and benchmarks the fast path independently', async () => {
    recognizeReceipt.mockImplementation(complete());
    mount();
    await screen.findByText('Review: 149');
    expect(recognizeReceipt.mock.calls[0][1].strategy).toBe('adaptive');
    start();
    await screen.findByText('3/3 erfolgreiche Läufe');
    expect(recognizeReceipt.mock.calls.map(([, options]) => options.strategy)).toEqual(['adaptive', 'fast', 'fast', 'fast']);
  });

  it('runs advanced OCR only on request and keeps both reports and the original draft', async () => {
    recognizeReceipt.mockImplementationOnce(complete()).mockImplementationOnce(complete()).mockImplementationOnce(complete()).mockImplementationOnce(complete()).mockImplementation(complete(second));
    mount();
    await screen.findByText('Review: 149');
    start();
    await screen.findByText('3/3 erfolgreiche Läufe');
    openAdvanced();
  fireEvent.click(screen.getByRole('button', { name: 'Erweiterten OCR-Benchmark starten' }));
    await screen.findByText('Erweiterter Benchmark');
    expect(recognizeReceipt.mock.calls.map(([, options]) => options.strategy)).toEqual(['adaptive', 'fast', 'fast', 'fast', 'advanced', 'advanced', 'advanced']);
    expect(recognizeReceipt.mock.calls.every(([file]) => file === photo)).toBe(true);
    expect(screen.getAllByText('3/3 erfolgreiche Läufe')).toHaveLength(2);
    expect(screen.getByText('Review: 149')).toBeTruthy();
    expect(screen.queryByText('Review: 159')).toBeNull();
  });
});

it('continues the advanced benchmark after its first recognition fails', async () => {
  recognizeReceipt.mockImplementationOnce(complete())
    .mockRejectedValueOnce(Object.assign(new Error('OCR failed'), { code: 'OCR_READ' }))
    .mockImplementationOnce(complete(second)).mockImplementationOnce(complete(second));
  mount();
  await screen.findByText('Review: 149');
  openAdvanced();
  fireEvent.click(screen.getByRole('button', { name: 'Erweiterten OCR-Benchmark starten' }));
  await screen.findByText('2/3 erfolgreiche Läufe');
  expect(recognizeReceipt.mock.calls.map(([, options]) => options.strategy)).toEqual(['adaptive', 'advanced', 'advanced', 'advanced']);
  expect(screen.getByText('Review: 149')).toBeTruthy();
  expect(screen.queryByText('Review: 159')).toBeNull();
});

it('uses one image preparation session for the initial scan and both benchmark strategies', async () => {
  recognizeReceipt.mockImplementation(complete());
  mount();
  await screen.findByText('Review: 149');
  start();
  await screen.findByText('3/3 erfolgreiche Läufe');
  openAdvanced();
  fireEvent.click(screen.getByRole('button', { name: 'Erweiterten OCR-Benchmark starten' }));
  await screen.findByText('Erweiterter Benchmark');
  const prepare = recognizeReceipt.mock.calls[0][1].prepare;
  expect(typeof prepare).toBe('function');
  expect(recognizeReceipt.mock.calls.every(([, options]) => options.prepare === prepare)).toBe(true);
});
