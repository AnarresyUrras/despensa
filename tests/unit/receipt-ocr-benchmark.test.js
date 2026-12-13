import { it, expect } from 'vitest';
import { scoreReceipt, evaluateReceiptText } from '../../scripts/receipt-ocr-benchmark.mjs';

const expected = {
  retailer: 'LIDL', date: '2026-01-03', totalCents: 400,
  items: [{ description: 'MUSTER BROT', amountCents: 200, quantity: 2, unit: 'stk' },
    { description: 'MUSTER SAFT', amountCents: 200 }]
};
const parsed = {
  ...expected,
  items: expected.items.map(item => ({ ...item, kind: 'product' }))
};

it('scores exact products, explicit quantities and metadata independently', () => {
  expect(scoreReceipt(expected, parsed)).toMatchObject({
    retailerCorrect: true, dateCorrect: true, totalCorrect: true,
    matchedItems: 2, expectedItems: 2, missingItems: 0, unexpectedItems: 0,
    matchedQuantities: 1, expectedQuantities: 1
  });
});

it('does not count a correct total as proof of correct item prices', () => {
  const actual = { ...parsed, items: [{ ...parsed.items[0], amountCents: 199 }, { ...parsed.items[1], amountCents: 201 }] };
  expect(scoreReceipt(expected, actual)).toMatchObject({ totalCorrect: true, matchedItems: 0, missingItems: 2, unexpectedItems: 2 });
});

it('counts duplicates only as many times as they occur in ground truth', () => {
  const actual = { ...parsed, items: [...parsed.items, parsed.items[0]] };
  expect(scoreReceipt(expected, actual)).toMatchObject({ matchedItems: 2, unexpectedItems: 1 });
});

it('counts wrong kinds and wrong quantities as errors without fuzzy matching', () => {
  const actual = { ...parsed, items: [{ ...parsed.items[0], quantity: 1 }, { ...parsed.items[1], kind: 'discount' }] };
  expect(scoreReceipt(expected, actual)).toMatchObject({ matchedItems: 1, matchedQuantities: 0, unexpectedItems: 1 });
});

it('reports an unavailable ground truth date separately from an OCR failure', () => {
  expect(scoreReceipt({ ...expected, date: null }, { ...parsed, date: null }).dateCorrect).toBeNull();
  expect(scoreReceipt(expected, { ...parsed, date: null }).dateCorrect).toBe(false);
});

it('scores suggested totals separately from extracted totals', () => {
  expect(scoreReceipt(expected, { ...parsed, totalCents: null, taxTotalSuggestionCents: 400 })).toMatchObject({ totalCorrect: false, suggestedTotalCorrect: true });
});

it('runs the actual parser and returns metrics rather than receipt text', () => {
  const result = evaluateReceiptText({ retailer: 'REWE', date: null, totalCents: 123, items: [{ description: 'TEST WARE', amountCents: 123 }] }, 'REWE\nTEST WARE 1,23\nSUMME EUR 1,23');
  expect(result).toMatchObject({ retailerCorrect: true, totalCorrect: true, matchedItems: 1 });
  expect(JSON.stringify(result).includes('TEST WARE')).toBe(false);
});

it('scores payment-derived suggestions separately from extracted totals', () => {
  expect(scoreReceipt(expected, { ...parsed, totalCents: null, paymentTotalSuggestionCents: 400 }))
    .toMatchObject({ totalCorrect: false, suggestedTotalCorrect: true, paymentTotalSuggestionCorrect: true });
});

it('scores numeric OCR suggestions separately from extracted totals', () => {
  expect(scoreReceipt(expected, { ...parsed, totalCents: null, numericTotalSuggestionCents: 399 }))
    .toMatchObject({ totalCorrect: false, suggestedTotalCorrect: false, numericTotalSuggestionCorrect: false });
});

it('does not count contradictory suggestions as an unqualified success', () => {
  expect(scoreReceipt(expected, { ...parsed, totalCents: null, taxTotalSuggestionCents: 400, paymentTotalSuggestionCents: 399 }))
    .toMatchObject({ totalCorrect: false, suggestedTotalCorrect: false, taxTotalSuggestionCorrect: true, paymentTotalSuggestionCorrect: false });
});

it('evaluates the same structured numeric OCR result used by the review workflow', () => {
  const expected = { retailer: 'REWE', date: null, totalCents: 123, items: [{ description: 'TEST WARE', amountCents: 123 }] };
  const text = 'REWE\nTEST WARE 1,23\nSUMME EUR 1,2X';
  const result = evaluateReceiptText(expected, { text, numericTotalText: text.replace('1,2X', '1,23') });
  expect(result).toMatchObject({ retailerCorrect: true, totalCorrect: false, matchedItems: 1,
    suggestedTotalCorrect: true, numericTotalSuggestionCorrect: true });
});
