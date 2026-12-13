import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReceiptReview } from '../../src/features/receipts/ReceiptReview.jsx';
import { parseReceiptOcr } from '../../src/domain/receipts/receiptOcrSelection.js';

afterEach(cleanup);

it('requires explicit acceptance of a numeric total suggestion and retains edited products', () => {
  const text = 'REWE\nBROT 2,49\nSUMME EUR 2,4X';
  const receipt = parseReceiptOcr({ text, numericTotalText: text.replace('2,4X', '2,49') });
  const onConfirm = vi.fn();
  const { container } = render(<ReceiptReview receipt={receipt} catalog={[]} locations={[]} onConfirm={onConfirm}/>);
  const total = screen.getByLabelText('Kassenbonsumme (€)');
  expect(total.value).toBe('');
  const description = screen.getByLabelText('Bezeichnung');
  fireEvent.change(description, { target: { value: 'Vollkornbrot' } });
  fireEvent.click(screen.getByRole('button', { name: 'OCR-Vorschlag übernehmen' }));
  expect(total.value).toBe('2,49');
  expect(description.value).toBe('Vollkornbrot');
  expect(container.querySelector('pre').textContent).toBe(text);
  expect(onConfirm).not.toHaveBeenCalled();
});

describe('numeric OCR review safety', () => {
  it('prevents accepting a suggestion while the review is locked', () => {
    const text = 'REWE\nBROT 2,49\nSUMME EUR 2,4X';
    const receipt = parseReceiptOcr({ text, numericTotalText: text.replace('2,4X', '2,49') });
    render(<ReceiptReview receipt={receipt} catalog={[]} locations={[]} locked/>);
    expect(screen.getByRole('button', { name: 'OCR-Vorschlag übernehmen' }).disabled).toBe(true);
  });
});
