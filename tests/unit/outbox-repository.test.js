import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest';

import {
  IDBFactory,
  IDBKeyRange,
  IDBObjectStore
} from 'fake-indexeddb';

import {
  createInventoryOutboxDraft,
  createOutboxScope
} from '../../src/services/outbox/operationContract.js';

import {
  openOutboxRepository
} from '../../src/services/outbox/outboxRepository.js';

const USER = '00000000-0000-4000-8000-000000000001';
const OTHER_USER = '00000000-0000-4000-8000-000000000002';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000003';
const OTHER_HOUSEHOLD = '00000000-0000-4000-8000-000000000004';
const PROJECT = 'https://fictional.example';
const NOW = 1797000000000;

function operationId(number) {
  return '00000000-0000-4000-8000-' +
    String(number).padStart(12, '0');
}

function scope(
  userId = USER,
  householdId = HOUSEHOLD,
  project = PROJECT
) {
  return createOutboxScope(
    project,
    userId,
    householdId
  );
}

function draft(
  number = 1,
  owner = scope(),
  delta = 2,
  createdAt = NOW
) {
  return createInventoryOutboxDraft(
    owner,
    {
      confirmed: false,
      request: {
        p_household_id: owner.householdId,
        p_operation_id: operationId(number),
        p_item_id: 'fictional-stock',
        p_quantity: 'closed',
        p_delta: delta
      }
    },
    createdAt
  );
}

describe('DB-02: Persistent outbox repository', () => {
  let factory;
  let repositories;

  beforeEach(() => {
    factory = new IDBFactory();
    repositories = [];
  });

  async function open() {
    const repository = await openOutboxRepository({
      factory,
      keyRange: IDBKeyRange,
      databaseName: 'fictional-outbox'
    });

    repositories.push(repository);

    return repository;
  }

  afterEach(() => {
    for (const repository of repositories) {
      repository.close();
    }

    vi.restoreAllMocks();
  });

  test('only same-instance queue survives restart as active; older and unscoped records stay quarantined', async () => {
    const old = createOutboxScope(PROJECT, USER, HOUSEHOLD, operationId(101));
    const current = createOutboxScope(PROJECT, USER, HOUSEHOLD, operationId(102));
    const repository = await open();
    const prior = await repository.enqueue(draft(1, old));
    const legacy = await repository.enqueue(draft(2));
    const currentRecord = await repository.enqueue(draft(3, current));
    await repository.enqueue(draft(4, scope(OTHER_USER)));
    await repository.enqueue(draft(5, scope(USER, OTHER_HOUSEHOLD)));
    await repository.enqueue(draft(6, scope(USER, HOUSEHOLD, 'https://other.example')));
    const reopened = await open();
    expect(await reopened.list(current)).toEqual([currentRecord]);
    expect(await reopened.get(current, prior.operationId)).toBeNull();
    expect(await reopened.quarantinedCount(current)).toBe(2);
    expect(await reopened.list(old)).toEqual([prior]);
    expect(await reopened.list(scope())).toEqual([legacy]);
    await expect(reopened.transition(current, prior.operationId, prior.revision, { type: 'start', now: NOW })).rejects.toThrow('not found');
    expect(await reopened.list(old)).toEqual([prior]);
  });

  test('a new scope has no pending operations', async () => {
    const repository = await open();

    expect(await repository.list(scope())).toEqual([]);
  });

  test('persists an accepted operation with initial lifecycle fields', async () => {
    const repository = await open();
    const input = draft();

    const record = await repository.enqueue(input);

    expect(record).toMatchObject({
      ...input,
      sequence: 1,
      status: 'pending',
      attempts: 0,
      updatedAt: NOW,
      nextAttemptAt: null,
      receipt: null,
      failure: null
    });

    expect(
      await repository.get(scope(), input.operationId)
    ).toEqual(record);
  });

  test('recovers operations after closing and reopening the database', async () => {
    const first = await open();

    const accepted = await first.enqueue(draft());

    first.close();

    const second = await open();

    expect(await second.list(scope())).toEqual([
      accepted
    ]);
  });

  test('preserves enqueue ordering independently of timestamps', async () => {
    const repository = await open();

    await repository.enqueue(draft(1, scope(), 2, NOW + 100));
    await repository.enqueue(draft(2, scope(), 2, NOW));

    const records = await repository.list(scope());

    expect(records.map(record => record.operationId))
      .toEqual([operationId(1), operationId(2)]);

    expect(records.map(record => record.sequence))
      .toEqual([1, 2]);
  });

  test('repeated enqueue preserves the original operation', async () => {
    const repository = await open();

    const first = await repository.enqueue(draft());

    const second = await repository.enqueue(
      draft(1, scope(), 2, NOW + 100)
    );

    expect(second).toEqual(first);
    expect(await repository.list(scope())).toHaveLength(1);
  });

  test('rejects reuse of an identifier with a different payload', async () => {
    const repository = await open();

    const accepted = await repository.enqueue(draft());

    await expect(
      repository.enqueue(draft(1, scope(), 99))
    ).rejects.toThrow('different payload');

    expect(await repository.list(scope()))
      .toEqual([accepted]);
  });

  test('recognizes equivalent payloads with different property ordering', async () => {
    const repository = await open();

    const input = draft();
    const first = await repository.enqueue(input);

    const reordered = {
      ...input,
      payload: {
        request: Object.fromEntries(
          Object.entries(input.payload.request).reverse()
        ),
        rpc: input.payload.rpc
      }
    };

    expect(await repository.enqueue(reordered))
      .toEqual(first);

    expect(await repository.list(scope())).toHaveLength(1);
  });

  test('isolates identical operation IDs belonging to different scopes', async () => {
    const repository = await open();

    const owners = [
      scope(),
      scope(OTHER_USER),
      scope(USER, OTHER_HOUSEHOLD),
      scope(
        USER,
        HOUSEHOLD,
        'https://other.example'
      )
    ];

    for (const owner of owners) {
      await repository.enqueue(draft(1, owner));
    }

    for (const owner of owners) {
      const records = await repository.list(owner);

      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject(owner);
    }
  });

  test('cannot retrieve another user operation by its identifier', async () => {
    const repository = await open();

    await repository.enqueue(draft());

    expect(
      await repository.get(
        scope(OTHER_USER),
        operationId(1)
      )
    ).toBeNull();
  });

  test('concurrent connections cannot enqueue duplicate operations', async () => {
    const first = await open();
    const second = await open();

    const results = await Promise.all([
      first.enqueue(draft()),
      second.enqueue(draft())
    ]);

    expect(results[0]).toEqual(results[1]);
    expect(await first.list(scope())).toHaveLength(1);
  });

  test('concurrent distinct operations receive unique ordered sequences', async () => {
    const first = await open();
    const second = await open();

    await Promise.all(
      Array.from({ length: 10 }, (_, index) => {
        const repository = index % 2 ? first : second;

        return repository.enqueue(draft(index + 1));
      })
    );

    const records = await first.list(scope());

    expect(records).toHaveLength(10);

    expect(records.map(record => record.sequence))
      .toEqual(
        Array.from({ length: 10 }, (_, index) => index + 1)
      );
  });

  test('does not acknowledge an aborted transaction', async () => {
    const repository = await open();
    const originalAdd = IDBObjectStore.prototype.add;

    const spy = vi.spyOn(
      IDBObjectStore.prototype,
      'add'
    ).mockImplementation(function (...args) {
      const request = originalAdd.apply(this, args);

      request.addEventListener(
        'success',
        () => this.transaction.abort(),
        { once: true }
      );

      return request;
    });

    try {
      await expect(
        repository.enqueue(draft())
      ).rejects.toThrow();

      expect(await repository.list(scope())).toEqual([]);
    } finally {
      spy.mockRestore();
    }

    const accepted = await repository.enqueue(draft());

    expect(accepted.status).toBe('pending');
    expect(await repository.list(scope())).toHaveLength(1);
  });

  test('rejects unsupported schema versions', async () => {
    const repository = await open();

    await expect(
      repository.enqueue({
        ...draft(),
        schemaVersion: 999
      })
    ).rejects.toThrow();

    expect(await repository.list(scope())).toEqual([]);
  });

  test('rejects preassigned lifecycle fields', async () => {
    const repository = await open();

    await expect(
      repository.enqueue({
        ...draft(),
        status: 'completed',
        sequence: 7
      })
    ).rejects.toThrow();

    expect(await repository.list(scope())).toEqual([]);
  });

  test('rejects inconsistent operation identifiers', async () => {
    const repository = await open();

    await expect(
      repository.enqueue({
        ...draft(),
        operationId: operationId(2)
      })
    ).rejects.toThrow();

    expect(await repository.list(scope())).toEqual([]);
  });

  test('rejects unexpected scope metadata', async () => {
    const repository = await open();

    await expect(
      repository.enqueue({
        ...draft(),
        scopeKey: 'fictional-other-scope'
      })
    ).rejects.toThrow();
  });

  test('returned records cannot mutate persisted data', async () => {
    const repository = await open();

    const accepted = await repository.enqueue(draft());

    const returned = await repository.get(
      scope(),
      operationId(1)
    );

    returned.payload.request.p_delta = 99;

    expect(await repository.get(scope(), operationId(1)))
      .toEqual(accepted);
  });

  test('fails explicitly when IndexedDB is unavailable', async () => {
    await expect(
      openOutboxRepository({
        factory: null
      })
    ).rejects.toThrow('IndexedDB is unavailable');
  });

  test('does not silently write through a closed connection', async () => {
    const repository = await open();

    repository.close();

    await expect(
      repository.enqueue(draft())
    ).rejects.toThrow();
  });
});
