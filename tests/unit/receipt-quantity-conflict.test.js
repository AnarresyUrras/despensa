import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { createReceiptReview } from '../../src/domain/receipts/receiptReview.js';
import { prepareReceiptPurchase } from '../../src/domain/receipts/receiptPurchase.js';

// Fictional receipt with the reported two-line OCR error pattern.
const parse = (...lines) => parseReceipt(lines.join('\n'));
const conflicting = (header = 'MUSTER MARKT') => parse(header, 'Datum 09.11.2026',
  'Backwaren', '3 x 0,48 € 1,77 € A', 'Summe 1,77 €');

describe('receipt quantity conflict recovery', () => {
  for (const header of ['NORMA', 'MUSTER MARKT']) {
    it(`preserves a conflicting two-line product as an unverified draft (${header})`, () => {
      const result = conflicting(header);
      assert.equal(result.items.length, 1);
      const [item] = result.items;
      assert.equal(item.description, 'Backwaren');
      assert.equal(item.quantity, 3);
      assert.equal(item.amountCents, 177);
      assert.equal(item.unitPriceCents, null);
      assert.deepEqual(item.quantityConflict, { quantity: 3, unitPriceCents: 48, amountCents: 177 });
      assert.equal(item.rawLine, 'Backwaren\n3 x 0,48 € 1,77 € A');
      assert.equal(result.differenceCents, 0);
      assert.equal(result.reconciled, false);
    });
  }

  it('does not make a product out of an orphan quantity breakdown', () => {
    const result = parse('MUSTER MARKT', '3 x 0,48 € 1,77 € A', 'Summe 1,77 €');
    assert.equal(result.items.length, 0);
    assert.equal(result.reconciled, false);
  });

  it('does not rescue malformed amounts or negative product amounts', () => {
    for (const line of ['3 x 0,488 € 1,77 € A', '3 x 0,48 € -1,77 € A', '0 x 0,48 € 1,77 € A']) {
      assert.equal(parse('NORMA', 'Backwaren', line, 'Summe 1,77 €').items.length, 0);
    }
  });

  it('leaves a valid breakdown unchanged', () => {
    const result = parse('NORMA', 'Backwaren', '3 x 0,59 € 1,77 € A', 'Summe 1,77 €');
    assert.equal(result.reconciled, true);
    assert.equal(result.items[0].unitPriceCents, 59);
    assert.equal(result.items[0].quantityConflict, undefined);
  });

  it('requires explicit item confirmation even when the arithmetic balances', () => {
    const review = createReceiptReview(conflicting('NORMA'), []);
    assert.equal(review.items.length, 1);
    const item = review.items[0];
    assert.equal(item.quantityConfirmed, false);
    assert.deepEqual(item.quantityConflict, { quantity: 3, unitPriceCents: 48, amountCents: 177 });
    item.destination = 'expense';
    assert.throws(() => prepareReceiptPurchase(review, [], []), /Mengenabweichungen/);
    item.quantityConfirmed = true;
    const payload = prepareReceiptPurchase(review, [], []);
    assert.equal(payload.items[0].amountCents, 177);
    assert.equal(payload.items[0].quantityConflict, undefined);
    assert.equal(payload.items[0].quantityConfirmed, undefined);
  });

  it('keeps the normal reconciliation guard after explicit confirmation', () => {
    const review = createReceiptReview(conflicting('NORMA'), []);
    assert.equal(review.items.length, 1);
    review.items[0].destination = 'expense';
    review.items[0].quantityConfirmed = true;
    review.total = '1,78';
    assert.throws(() => prepareReceiptPurchase(review, [], []), /Kassenbonsumme/);
  });
});
