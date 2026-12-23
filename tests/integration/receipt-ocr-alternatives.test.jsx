import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReceiptPreparation } from '../../src/features/receipts/ReceiptPreparation.jsx';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

vi.mock('../../src/services/receipts/ocrService.js', () => ({ recognizeReceipt: vi.fn() }));
const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const fast = { text: 'NORMA\nMilch 1,49 €\nSumme 1,49 €', confidence: 95 };
const alternative = { text: 'NORMA\nBrot 2,19 €\nSumme 2,19 €', confidence: 65 };
const response = { ...fast, candidates: [{ mode: '6', source: 'full-frame', result: fast }, { mode: '4', source: 'enhanced', result: alternative }] };
const mount = () => render(<ReceiptPreparation photo={photo} onClose={vi.fn()} onRetake={vi.fn()}/>);
const compare = () => { const summary = screen.getByText('Erweiterte OCR-Werkzeuge'); if (!summary.parentElement.open) fireEvent.click(summary); fireEvent.click(screen.getByRole('button', { name: 'OCR-Varianten vergleichen' })); };
const choose = name => fireEvent.click(screen.getByRole('button', { name: `${name} übernehmen` }));

afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks(); });

describe('explicit OCR draft comparison', () => {
  it('keeps manual edits until the user accepts a different full draft', async () => {
    recognizeReceipt.mockResolvedValueOnce(fast).mockResolvedValueOnce(response);
    mount();
    await screen.findByLabelText('Bezeichnung');
    fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Milch korrigiert' } });
    compare();
    fireEvent.click(await screen.findByText(/^PSM 4 ·/));
    await screen.findByRole('button', { name: 'PSM 4 übernehmen' });
    expect(recognizeReceipt.mock.calls[1][1]).toMatchObject({ strategy: 'advanced', collectCandidates: true });
    expect(screen.getByLabelText('Bezeichnung').value).toBe('Milch korrigiert');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    choose('PSM 4');
    expect(screen.getByLabelText('Bezeichnung').value).toBe('Milch korrigiert');
    choose('PSM 4');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Bezeichnung').value).toBe('Brot');
    expect(screen.getByLabelText('Kassenbonsumme (€)').value).toBe('2,19');
    fireEvent.click(screen.getByRole('button', { name: 'Text neu auswerten' }));
    expect(screen.getByLabelText('Bezeichnung').value).toBe('Brot');
    fireEvent.click(screen.getByText(/^Schneller Entwurf ·/));
    choose('Schneller Entwurf');
    expect(screen.getByLabelText('Bezeichnung').value).toBe('Milch');
  });

  it('cancels comparison without applying a late result', async () => {
    let resolve;
    recognizeReceipt.mockResolvedValueOnce(fast).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    mount();
    await screen.findByLabelText('Bezeichnung');
    compare();
    fireEvent.click(await screen.findByRole('button', { name: 'Vergleich abbrechen' }));
    expect(recognizeReceipt.mock.calls[1][1].signal.aborted).toBe(true);
    await act(async () => resolve(response));
    await screen.findByText('Vergleich abgebrochen.');
    expect(screen.queryByRole('button', { name: 'PSM 4 übernehmen' })).toBeNull();
    expect(screen.getByLabelText('Bezeichnung').value).toBe('Milch');
  });
});

it('offers a regional draft without automatically replacing edits', async () => {
  recognizeReceipt.mockResolvedValueOnce(fast).mockResolvedValueOnce(response).mockResolvedValueOnce({
    ...fast, candidates: [{ mode: 'regions', source: 'regions', result: alternative }]
  });
  mount();
  await screen.findByLabelText('Bezeichnung');
  compare();
  await screen.findByText(/^PSM 4 ·/);
  fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Milch korrigiert' } });
  fireEvent.click(screen.getByRole('button', { name: 'OCR nach Regionen' }));
  fireEvent.click(await screen.findByText(/^Regionen ·/));
  expect(recognizeReceipt.mock.calls[2][1]).toMatchObject({ strategy: 'advanced', collectCandidates: true, compareRegions: true });
  expect(screen.getByText(/^PSM 4 ·/)).toBeTruthy();
  expect(screen.getByLabelText('Bezeichnung').value).toBe('Milch korrigiert');
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  choose('Regionen');
  expect(screen.getByLabelText('Bezeichnung').value).toBe('Milch korrigiert');
  choose('Regionen');
  expect(screen.getByLabelText('Bezeichnung').value).toBe('Brot');
});
