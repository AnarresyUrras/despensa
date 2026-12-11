import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest';

import {
  IDBFactory
} from 'fake-indexeddb';

import {
  fromRows
} from '../../src/domain/householdData.js';

import {
  createOutboxScope,
  OPERATION_TYPES
} from '../../src/services/outbox/operationContract.js';

import {
  openOutboxRepository
} from '../../src/services/outbox/outboxRepository.js';

import {
  createOperationAdmission
} from '../../src/services/outbox/operationAdmission.js';

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const OPERATION = '00000000-0000-4000-8000-000000000003';
const OTHER_OPERATION = '00000000-0000-4000-8000-000000000004';
const NOW = 1797000000000;

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

function fixtureRows() {
  return [
    {
      id: 'cat-a',
      kind: 'cat',
      data: {
        id: 'cat-a',
        name: 'Fictional pantry'
      }
    },
    {
      id: 'catalog-a',
      kind: 'catalog',
      data: {
        id: 'catalog-a',
        name: 'Fictional beans',
        usualPrice: 2,
        unit: 'latas'
      }
    }
  ];
}

function adjustment() {
  return {
    confirmed: false,
    request: {
      p_household_id: HOUSEHOLD,
      p_operation_id: OPERATION,
      p_item_id: 'fictional-stock',
      p_quantity: 'closed',
      p_delta: 2
    }
  };
}

function changePrice(data) {
  data.catalog[0].usualPrice = 3;
}

describe('DB-02: Durable operation admission', () => {
  let repository;
  let rows;
  let view;
  let dependencies;
  let admission;

  beforeEach(async () => {
    repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    rows = fixtureRows();
    view = fromRows(structuredClone(rows));

    dependencies = {
      repository,
      scope,
      isCurrent: vi.fn(() => true),
      getConfirmedRows: vi.fn(() => rows),
      getConfirmedView: vi.fn(() => view),
      clock: () => NOW
    };

    admission = createOperationAdmission(dependencies);
  });

  afterEach(() => {
    repository?.close();
    vi.restoreAllMocks();
  });

  test('prepares a mutation without changing confirmed data', () => {
    const original = structuredClone(view);

    const draft = admission.prepareMutation(
      changePrice,
      OPERATION
    );

    expect(draft.type)
      .toBe(OPERATION_TYPES.HOUSEHOLD_MUTATION);

    expect(draft.operationId).toBe(OPERATION);
    expect(view).toEqual(original);

    expect(rows[1].data.usualPrice).toBe(2);

    expect(draft.payload.request.p_payload.changes)
      .toEqual([{
        id: 'catalog-a',
        kind: 'catalog',
        expected: rows[1].data,
        next: {
          ...rows[1].data,
          usualPrice: 3
        }
      }]);
  });

  test('preparation alone does not accept an operation', async () => {
    admission.prepareMutation(changePrice, OPERATION);

    expect(await repository.list(scope)).toEqual([]);
  });

  test('acknowledges local acceptance after durable enqueue', async () => {
    const draft = admission.prepareMutation(
      changePrice,
      OPERATION
    );

    const result = await admission.accept(draft);

    expect(result.outcome).toBe('accepted');
    expect(result.active).toBe(true);
    expect(result.record.status).toBe('pending');

    expect(await repository.get(scope, OPERATION))
      .toEqual(result.record);

    // Local acceptance does not imply server confirmation.
    expect(result.record.receipt).toBeNull();
    expect(view.catalog[0].usualPrice).toBe(2);
  });

  test('does not enqueue a no-op mutation', async () => {
    const draft = admission.prepareMutation(
      () => {},
      OPERATION
    );

    expect(draft).toBeNull();

    expect(await admission.accept(draft)).toEqual({
      outcome: 'unchanged',
      active: true,
      record: null
    });

    expect(await repository.list(scope)).toEqual([]);
  });

  test('retains the original draft across repeated acceptance', async () => {
    const mutator = vi.fn(changePrice);

    const draft = admission.prepareMutation(
      mutator,
      OPERATION
    );

    const first = await admission.accept(draft);
    const second = await admission.accept(draft);

    expect(first.record).toEqual(second.record);
    expect(mutator).toHaveBeenCalledTimes(1);

    expect(await repository.list(scope)).toHaveLength(1);
  });

  test('does not regenerate IDs after a storage failure', async () => {
    const draft = admission.prepareMutation(
      changePrice,
      OPERATION
    );

    const enqueue = vi.fn()
      .mockRejectedValueOnce(
        new Error('Fictional storage failure')
      )
      .mockImplementation(
        input => repository.enqueue(input)
      );

    const gateway = createOperationAdmission({
      ...dependencies,
      repository: { enqueue }
    });

    await expect(gateway.accept(draft))
      .rejects.toThrow('storage failure');

    expect(await repository.list(scope)).toEqual([]);

    const result = await gateway.accept(draft);

    expect(result.record.operationId).toBe(OPERATION);
    expect(enqueue.mock.calls[0])
      .toEqual(enqueue.mock.calls[1]);
  });

  test('retains preconditions after a remote update', async () => {
    const draft = admission.prepareMutation(
      changePrice,
      OPERATION
    );

    rows[1].data.usualPrice = 4;
    view.catalog[0].usualPrice = 4;

    const result = await admission.accept(draft);

    const change =
      result.record.payload.request.p_payload.changes[0];

    expect(change.expected.usualPrice).toBe(2);
    expect(change.next.usualPrice).toBe(3);
    expect(view.catalog[0].usualPrice).toBe(4);
  });

  test('requires an authoritative snapshot for generic writes', () => {
    dependencies.getConfirmedRows.mockReturnValue(null);

    const mutator = vi.fn(changePrice);

    expect(() => admission.prepareMutation(
      mutator,
      OPERATION
    )).toThrow('Authoritative household snapshot required');

    expect(mutator).not.toHaveBeenCalled();
  });

  test('rejects inconsistent confirmed and normalized snapshots', () => {
    rows[1].data.usualPrice = 4;

    expect(() => admission.prepareMutation(
      changePrice,
      OPERATION
    )).toThrow('do not match');
  });

  test('rejects asynchronous mutators', () => {
    expect(() => admission.prepareMutation(
      async () => {},
      OPERATION
    )).toThrow('must be synchronous');
  });

  test('requires a stable operation identifier', () => {
    expect(() => admission.prepareMutation(
      changePrice
    )).toThrow('Operation identifier required');
  });

  test('preserves the original inventory operation identifier', async () => {
    const operation = adjustment();

    const draft = admission.prepareInventory(operation);
    const result = await admission.accept(draft);

    expect(result.record.type)
      .toBe(OPERATION_TYPES.INVENTORY_ADJUSTMENT);

    expect(result.record.operationId).toBe(OPERATION);
    expect(result.record.payload.request)
      .toEqual(operation.request);
  });

  test('preserves inventory adjustments without a raw snapshot', () => {
    dependencies.getConfirmedRows.mockReturnValue(null);

    const draft = admission.prepareInventory(
      adjustment()
    );

    expect(draft.payload.request.p_delta).toBe(2);

    // The active scope must still be established by the
    // household and authentication lifecycle.
  });

  test('rejects a draft owned by another user', async () => {
    const otherScope = createOutboxScope(
      scope.projectScope,
      '00000000-0000-4000-8000-000000000099',
      HOUSEHOLD
    );

    const otherAdmission = createOperationAdmission({
      ...dependencies,
      scope: otherScope
    });

    const draft = otherAdmission.prepareMutation(
      changePrice,
      OPERATION
    );

    await expect(admission.accept(draft))
      .rejects.toThrow('scope mismatch');

    expect(await repository.list(scope)).toEqual([]);
    expect(await repository.list(otherScope)).toEqual([]);
  });

  test('rejects preparation after the active scope changes', () => {
    dependencies.isCurrent.mockReturnValue(false);

    expect(() => admission.prepareMutation(
      changePrice,
      OPERATION
    )).toThrow('no longer active');

    expect(() => admission.prepareInventory(
      adjustment()
    )).toThrow('no longer active');
  });

  test('rejects acceptance after the active scope changes', async () => {
    const draft = admission.prepareMutation(
      changePrice,
      OPERATION
    );

    dependencies.isCurrent.mockReturnValue(false);

    await expect(admission.accept(draft))
      .rejects.toThrow('no longer active');

    expect(await repository.list(scope)).toEqual([]);
  });

  test('preserves a late acceptance under the original identity', async () => {
    const draft = admission.prepareMutation(
      changePrice,
      OPERATION
    );

    const gateway = createOperationAdmission({
      ...dependencies,
      repository: {
        enqueue: async input => {
          const record = await repository.enqueue(input);

          dependencies.isCurrent.mockReturnValue(false);

          return record;
        }
      }
    });

    const result = await gateway.accept(draft);

    expect(result.outcome).toBe('accepted');
    expect(result.active).toBe(false);

    expect(await repository.get(scope, OPERATION))
      .toEqual(result.record);
  });

  test('preserves ordering of separately accepted intentions', async () => {
    const first = admission.prepareMutation(
      changePrice,
      OPERATION
    );

    const second = admission.prepareMutation(
      data => {
        data.categories[0].name = 'Fictional renamed pantry';
      },
      OTHER_OPERATION
    );

    await admission.accept(first);
    await admission.accept(second);

    const pending = await repository.list(scope);

    expect(pending.map(record => record.operationId))
      .toEqual([OPERATION, OTHER_OPERATION]);

    expect(pending.every(record => record.status === 'pending'))
      .toBe(true);

    expect(view.catalog[0].usualPrice).toBe(2);
  });
});
