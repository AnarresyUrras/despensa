import { describe, expect, it } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { parseReceiptOcr } from '../../src/domain/receipts/receiptOcrSelection.js';

const text = 'UNKNOWN\nBROT 1,50 x 2 3,00 A\nZu zahlen 3,00';

describe('manual retailer selection', () => {
  it('uses the selected retailer adapter instead of automatic detection', () => {
    const result = parseReceipt(text, { retailerOverride: 'LIDL' });
    expect(result.retailer).toBe('LIDL');
    expect(result.items[0]).toMatchObject({ description: 'BROT', quantity: 2, amountCents: 300 });
  });
  it('allows changing an incorrect automatically detected retailer', () => {
    expect(parseReceipt('REWE\n' + text, { retailerOverride: 'LIDL' }).retailer).toBe('LIDL');
  });
  it('preserves automatic detection with no override', () => {
    expect(parseReceipt('REWE\nBROT 3,00\nSUMME EUR 3,00', {}).retailer).toBe('REWE');
    expect(parseReceipt(text).retailer).toBe(null);
  });
  it('rejects unsupported override values', () => {
    let error = false;
    try { parseReceipt(text, { retailerOverride: 'NOT-A-PARSER' }); } catch { error = true; }
    expect(error).toBe(true);
  });
  it('uses the override for spatial and numeric candidates as well as raw text', () => {
    const result = parseReceiptOcr({ text, spatialText: text }, { retailerOverride: 'LIDL' });
    expect(result.retailer).toBe('LIDL');
    expect(result.items[0].quantity).toBe(2);
    const numeric = parseReceiptOcr({ text: 'UNKNOWN\nBROT 3,00\nSUMME EUR 3,0X',
      numericTotalText: 'UNKNOWN\nBROT 3,00\nSUMME EUR 3,00' }, { retailerOverride: 'REWE' });
    expect(numeric.numericTotalSuggestionCents).toBe(300);
  });
});
