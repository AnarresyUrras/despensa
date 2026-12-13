import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseReceiptOcr } from '../src/domain/receipts/receiptOcrSelection.js';

function normalizeDescription(value) {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toUpperCase();
}

function itemKey(item) {
  return JSON.stringify([normalizeDescription(item.description), item.kind ?? 'product', item.amountCents]);
}

function quantityKey(item) {
  return JSON.stringify([itemKey(item), item.quantity, item.unit ?? null]);
}

function countMatches(expected, actual, key) {
  const remaining = new Map();
  for (const item of actual) {
    const value = key(item);
    remaining.set(value, (remaining.get(value) ?? 0) + 1);
  }
  let matches = 0;
  for (const item of expected) {
    const value = key(item);
    const count = remaining.get(value) ?? 0;
    if (count > 0) {
      matches++;
      remaining.set(value, count - 1);
    }
  }
  return matches;
}

// Exact item/price/kind matching with multiplicity; deliberately no fuzzy credit.
export function scoreReceipt(expected, actual) {
  const matchedItems = countMatches(expected.items, actual.items, itemKey);
  const quantities = expected.items.filter(item => item.quantity != null);
  const matchedQuantities = countMatches(quantities, actual.items, quantityKey);
  const scoreSuggestion = value => expected.totalCents == null || value == null
    ? null : expected.totalCents === value;
  const taxTotalSuggestionCorrect = scoreSuggestion(actual.taxTotalSuggestionCents);
  const paymentTotalSuggestionCorrect = scoreSuggestion(actual.paymentTotalSuggestionCents);
  const numericTotalSuggestionCorrect = scoreSuggestion(actual.numericTotalSuggestionCents);
  const suggestions = [taxTotalSuggestionCorrect, paymentTotalSuggestionCorrect, numericTotalSuggestionCorrect]
    .filter(value => value !== null);
  return {
    retailerCorrect: expected.retailer == null ? null : expected.retailer === actual.retailer,
    dateCorrect: expected.date == null ? null : expected.date === actual.date,
    totalCorrect: expected.totalCents == null ? null : expected.totalCents === actual.totalCents,
    suggestedTotalCorrect: suggestions.length ? suggestions.every(Boolean) : null,
    taxTotalSuggestionCorrect,
    paymentTotalSuggestionCorrect,
    numericTotalSuggestionCorrect,
    expectedItems: expected.items.length,
    matchedItems,
    missingItems: expected.items.length - matchedItems,
    unexpectedItems: actual.items.length - matchedItems,
    expectedQuantities: quantities.length,
    matchedQuantities
  };
}

export function evaluateReceiptText(expected, input) {
  return scoreReceipt(expected, parseReceiptOcr(typeof input === 'string' ? { text: input } : input));
}

// Local-only CLI. Input contains private receipt text; output contains metrics only.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) {
    console.error('Usage: node scripts/receipt-ocr-benchmark.mjs <local-cases.json>');
    process.exitCode = 1;
  } else {
    const cases = JSON.parse(await readFile(process.argv[2], 'utf8'));
    const results = cases.flatMap(({ id, expected, variants }) => variants.map(({ id: variant, ...ocrResult }) => ({
      id, variant, ...evaluateReceiptText(expected, ocrResult)
    })));
    console.log(JSON.stringify(results, null, 2));
  }
}
