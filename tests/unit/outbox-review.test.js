import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test
} from 'vitest';

import { IDBFactory } from 'fake-indexeddb';

import {
  createOutboxScope,
  createHouseholdMutationOutboxDraft
} from '../../src/services/outbox/operationContract.js';

import {
  openOutboxRepository
} from '../../src/services/outbox/outboxRepository.js';

import {
  canDiscardRejectedQueue,
  assertDiscardableQueue,
  reviewSignature,
  manualRetryEvent,
  assertFormUnchanged
} from '../../src/services/outbox/outboxReview.js';

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const NOW = 1797000000000;

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

function draft(number) {
  return createHouseholdMutationOutboxDraft(
    scope,
    [{
      id: 'cat-' + number,
      kind: 'cat',
      expected: null,
      next: {
        id: 'cat-' + number,
        name: 'Fictional category'
      }
    }],
    '00000000-0000-4000-8000-' +
      String(number).padStart(12, '0'),
    NOW
  );
}

describe('DB-02: Safe manual queue controls', () => {
  let repository;

  beforeEach(async () => {
    repository = await openOutboxRepository({
      factory: new IDBFactory()
    });
  });

  afterEach(() => {
    repository.close();
  });

  async function createConflict() {
    const pending = await repository.enqueue(draft(1));

    const processing = await repository.transition(
      scope,
      pending.operationId,
      pending.revision,
      {
        type: 'start',
        now: NOW,
        jitter: 1
      }
    );

    return repository.transition(
      scope,
      processing.operationId,
      processing.revision,
      {
        type: 'reject',
        now: NOW,
        jitter: 1,
        error: {
          code: 'PT409',
          status: 409
        }
      }
    );
  }

  test('allows explicit discard of a rejected conflict', async () => {
    const conflict = await createConflict();

    expect(conflict.status).toBe('conflict');

    const records = await repository.list(scope);

    expect(canDiscardRejectedQueue(records)).toBe(true);

    expect(await repository.discardRejectedQueue(
      scope,
      reviewSignature(records)
    )).toBe(1);

    expect(await repository.list(scope)).toEqual([]);
  });

  test('discards reviewed never-dispatched dependants atomically', async () => {
    await createConflict();
    await repository.enqueue(draft(2));

    const records = await repository.list(scope);

    expect(await repository.discardRejectedQueue(
      scope,
      reviewSignature(records)
    )).toBe(2);

    expect(await repository.list(scope)).toEqual([]);
  });

  test('rejects discard if the queue changed after review', async () => {
    await createConflict();

    const signature = reviewSignature(
      await repository.list(scope)
    );

    await repository.enqueue(draft(2));

    await expect(repository.discardRejectedQueue(
      scope,
      signature
    )).rejects.toThrow('Queue changed');

    expect(await repository.list(scope)).toHaveLength(2);
  });

  test('does not discard a conflict with a different revision', async () => {
    await createConflict();

    const signature = reviewSignature(
      await repository.list(scope)
    );

    signature[0].revision += 1;

    await expect(repository.discardRejectedQueue(
      scope,
      signature
    )).rejects.toThrow();

    expect(await repository.list(scope)).toHaveLength(1);
  });

  test.each([
    'processing',
    'retry_wait',
    'confirmed',
    'failed',
    'auth_required'
  ])('does not discard an unresolved %s operation', status => {
    const record = {
      status,
      operationId: 'fictional-operation',
      sequence: 1,
      revision: 1,
      failure: { kind: 'unknown' }
    };

    expect(canDiscardRejectedQueue([record]))
      .toBe(false);
  });

  test('rejects discard of a previously attempted dependant', async () => {
    const conflict = await createConflict();

    const records = [
      conflict,
      {
        status: 'pending',
        attempts: 1,
        revision: 2,
        sequence: 2
      }
    ];

    expect(canDiscardRejectedQueue(records))
      .toBe(false);

    expect(() => assertDiscardableQueue(
      records,
      reviewSignature(records)
    )).toThrow();
  });

  test('keeps operations belonging to other households', async () => {
    await createConflict();

    const otherScope = createOutboxScope(
      scope.projectScope,
      USER,
      '00000000-0000-4000-8000-000000000099'
    );

    const other = createHouseholdMutationOutboxDraft(
      otherScope,
      draft(2).payload.request.p_payload.changes,
      draft(2).operationId,
      NOW
    );

    await repository.enqueue(other);

    await repository.discardRejectedQueue(
      scope,
      reviewSignature(await repository.list(scope))
    );

    expect(await repository.list(otherScope))
      .toHaveLength(1);
  });

  test('resumes authentication without replacing the request', () => {
    expect(manualRetryEvent({
      status: 'auth_required'
    })).toBe('resume_auth');
  });

  test.each(['transient', 'unknown'])(
    'retries %s submission failures with the original ID',
    kind => {
      expect(manualRetryEvent({
        status: 'failed',
        failure: { kind }
      })).toBe('retry');
    }
  );

  test('only retries reconciliation after confirmation', () => {
    expect(manualRetryEvent({
      status: 'confirmed',
      failure: { kind: 'transient' },
      receipt: { action: 'fictional' }
    })).toBe('retry_reconciliation');
  });

  test.each(['conflict', 'permanent'])(
    'does not automatically reset a %s failure',
    kind => {
      expect(manualRetryEvent({
        status: 'failed',
        failure: { kind }
      })).toBeNull();
    }
  );
});

describe('DB-02: Form-open conflict protection', () => {
  const original = {
    id: 'catalog-a',
    name: 'Fictional beans',
    usualPrice: 2,
    priceHistory: []
  };

  const editing = {
    kind: 'catalog',
    id: original.id,
    original
  };

  test('accepts an unchanged record', () => {
    expect(() => assertFormUnchanged(
      editing,
      'catalog',
      original.id,
      structuredClone(original)
    )).not.toThrow();
  });

  test('rejects a remote edit while the form is open', () => {
    expect(() => assertFormUnchanged(
      editing,
      'catalog',
      original.id,
      {
        ...original,
        usualPrice: 3
      }
    )).toThrow('Record changed');
  });

  test('rejects a record deleted while editing', () => {
    expect(() => assertFormUnchanged(
      editing,
      'catalog',
      original.id,
      undefined
    )).toThrow('Record changed');
  });

  test('does not mistake object key order for a conflict', () => {
    expect(() => assertFormUnchanged(
      editing,
      'catalog',
      original.id,
      Object.fromEntries(
        Object.entries(original).reverse()
      )
    )).not.toThrow();
  });

  test('rejects an unrelated editing context', () => {
    expect(() => assertFormUnchanged(
      editing,
      'shopping',
      original.id,
      original
    )).toThrow('Record changed');
  });
});
