import { describe, expect, it } from 'vitest';
import { transitionOperation } from '../../src/services/outbox/operationLifecycle.js';
import { canDiscardRejectedQueue, manualRetryEvent, assertDiscardableQueue, reviewSignature } from '../../src/services/outbox/outboxReview.js';

const now = 1797000000000;
const record = (rpc = 'register_receipt_purchase') => ({
  operationId: '00000000-0000-4000-8000-000000000001', sequence: 1,
  status: 'pending', attempts: 0, revision: 0, reconciliationAttempts: 0,
  nextAttemptAt: null, failure: null, receipt: null, updatedAt: now,
  payload: { rpc, request: { p_operation_id: '00000000-0000-4000-8000-000000000001', p_payload: { totalCents: 298 } } }
});
const step = (value, type, extra = {}) => transitionOperation(value, { type, now, jitter: 1, ...extra });
const reject = (value, error) => step(step(value, 'start'), 'reject', { error });

describe('RECEIPT-01: safe recovery after rejection', () => {
  it('allows explicit discard of a first definite receipt rejection', () => {
    const failed = reject(record(), { code: '22023', status: 400 });
    expect(failed.status).toBe('failed');
    expect(canDiscardRejectedQueue([failed])).toBe(true);
    expect(() => assertDiscardableQueue([failed], reviewSignature([failed]))).not.toThrow();
    expect(canDiscardRejectedQueue([failed, { ...record(), sequence: 2, attempts: 1 }])).toBe(false);
  });

  it('does not discard a generic HTTP rejection or a rejection after an uncertain attempt', () => {
    expect(canDiscardRejectedQueue([reject(record(), { status: 400 })])).toBe(false);
    const unknown = reject(record(), {});
    const restarted = step(unknown, 'retry');
    const failed = reject(restarted, { code: '22023' });
    expect(canDiscardRejectedQueue([failed])).toBe(false);
    expect(manualRetryEvent(failed)).toBe('retry');
    const next = step(failed, 'retry');
    expect(next.status).toBe('pending');
    expect(next.payload).toEqual(failed.payload);
    expect(next.operationId).toBe(failed.operationId);
  });

  it('allows explicit retry of a rejected receipt without changing its request', () => {
    const failed = reject(record(), { code: 'PGRST202' });
    expect(manualRetryEvent(failed)).toBe('retry');
    expect(step(failed, 'retry').payload).toEqual(failed.payload);
  });

  it('does not change other workflows or permit discard of a confirmed operation', () => {
    const failed = reject(record('register_purchase'), { code: '22023' });
    expect(manualRetryEvent(failed)).toBeNull();
    expect(canDiscardRejectedQueue([failed])).toBe(false);
    const rejected = reject(record(), { code: '22023' });
    expect(canDiscardRejectedQueue([{ ...rejected, receipt: { action: 'register_receipt_purchase' } }])).toBe(false);
  });
});

describe('BUG-143: reviewed purchase recovery', () => {
  for (const rpc of ['confirm_reviewed_shopping_purchase', 'register_reviewed_receipt_purchase']) {
    it('can discard a first definite rejection of ' + rpc, () => {
      const rejected = reject(record(rpc), { code: '22023', status: 400 });
      expect(canDiscardRejectedQueue([rejected])).toBe(true);
      expect(manualRetryEvent(rejected)).toBe('retry');
    });

    it('only treats a structured first conflict as discardable for ' + rpc, () => {
      expect(canDiscardRejectedQueue([reject(record(rpc), { code: 'PT409' })])).toBe(true);
      expect(canDiscardRejectedQueue([reject(record(rpc), { status: 409 })])).toBe(false);
      const uncertain = reject(record(rpc), {});
      const failed = reject(step(uncertain, 'retry'), { code: 'PT409' });
      expect(canDiscardRejectedQueue([failed])).toBe(false);
      expect(manualRetryEvent(failed)).toBe('retry');
    });

    it('preserves an uncertain earlier submission of ' + rpc, () => {
      const uncertain = reject(record(rpc), {});
      const failed = reject(step(uncertain, 'retry'), { code: '22023' });
      expect(canDiscardRejectedQueue([failed])).toBe(false);
      expect(manualRetryEvent(failed)).toBe('retry');
      expect(step(failed, 'retry').payload).toEqual(failed.payload);
    });
  }
});
