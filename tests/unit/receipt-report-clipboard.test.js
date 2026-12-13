import { describe, expect, it } from 'vitest';
import { copyReceiptReport } from '../../src/features/receipts/receiptReportClipboard.js';

const json = JSON.stringify({ status: 'success', totalMs: 4800, confidence: 36 }, null, 2);

describe('receipt report clipboard', () => {
  it('copies the complete JSON without changing its formatting', async () => {
    const writes = [];
    expect(await copyReceiptReport(json, { writeText: async value => { writes.push(value); } })).toBe(true);
    expect(writes).toEqual([json]);
  });

  it('requests a manual fallback when the clipboard is unavailable', async () => {
    expect(await copyReceiptReport(json, null)).toBe(false);
    expect(await copyReceiptReport(json, {})).toBe(false);
  });

  it('requests a manual fallback when permission is denied', async () => {
    expect(await copyReceiptReport(json, { writeText: async () => { throw new Error('Permission denied'); } })).toBe(false);
  });

  it('handles a synchronous clipboard failure', async () => {
    expect(await copyReceiptReport(json, { writeText: () => { throw new Error('Unavailable'); } })).toBe(false);
  });
});
