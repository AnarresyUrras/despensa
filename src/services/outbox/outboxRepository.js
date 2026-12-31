import {
  validateBinaryDraft
} from './durableAttachments.js';

import {
  assertDiscardableQueue,
  unfinishedOperations
} from './outboxReview.js';

import {
  cloneOperationPayload,
  createInventoryOutboxDraft,
  createOutboxScope,
  outboxScopeKey,
  OPERATION_TYPES
} from './operationContract.js';
import { transitionOperation } from './operationLifecycle.js';

export const OUTBOX_DATABASE_NAME = 'vorratsmanager-outbox';
export const OUTBOX_DATABASE_VERSION = 1;

const STORE = 'operations';
const SCOPE_INDEX = 'by_scope';
const ID_INDEX = 'by_scope_and_operation';

function canonical(value) {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, canonical(value[key])])
    );
  }

  return value;
}

function equalPayload(first, second) {
  return JSON.stringify(canonical(first)) ===
    JSON.stringify(canonical(second));
}

function validateJsonDraft(input) {
  const draft = cloneOperationPayload(input);

  if (
    !draft ||
    typeof draft !== 'object' ||
    Array.isArray(draft)
  ) {
    throw new TypeError('Invalid outbox draft');
  }

  const operation = {
    request: draft.payload?.request,
    confirmed: false
  };

  if (
    draft.type === OPERATION_TYPES.INVENTORY_WORKFLOW ||
    draft.type === OPERATION_TYPES.HOUSEHOLD_MUTATION
  ) {
    operation.workflow = draft.payload?.rpc;
  } else if (draft.type !== OPERATION_TYPES.INVENTORY_ADJUSTMENT) {
    throw new TypeError('Unsupported outbox operation type');
  }

  const validated = createInventoryOutboxDraft(
    draft,
    operation,
    draft.createdAt
  );

  if (!equalPayload(draft, validated)) {
    throw new TypeError('Invalid outbox draft fields');
  }

  return validated;
}

function openDatabase(factory, databaseName) {
  return new Promise((resolve, reject) => {
    if (!factory || typeof factory.open !== 'function') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }

    const request = factory.open(
      databaseName,
      OUTBOX_DATABASE_VERSION
    );

    let abandoned = false;

    request.onupgradeneeded = event => {
      if (abandoned) {
        request.transaction.abort();
        return;
      }

      if (event.oldVersion !== 0) {
        request.transaction.abort();
        return;
      }

      const store = request.result.createObjectStore(STORE, {
        keyPath: 'sequence',
        autoIncrement: true
      });

      store.createIndex(
        SCOPE_INDEX,
        'scopeKey',
        { unique: false }
      );

      store.createIndex(
        ID_INDEX,
        ['scopeKey', 'operationId'],
        { unique: true }
      );
    };

    request.onerror = () => {
      reject(
        request.error || new Error('Outbox database open failed')
      );
    };

    request.onblocked = () => {
      abandoned = true;
      reject(new Error('Outbox database upgrade is blocked'));
    };

    request.onsuccess = () => {
      const database = request.result;

      if (abandoned) {
        database.close();
        return;
      }

      database.onversionchange = () => {
        database.close();
      };

      resolve(database);
    };
  });
}

// Resolve only after the whole transaction has committed.
// Request success alone does not establish durable acceptance.
function transact(database, mode, action) {
  return new Promise((resolve, reject) => {
    const transaction = mode === 'readwrite'
      ? database.transaction(
          STORE,
          mode,
          { durability: 'strict' }
        )
      : database.transaction(STORE, mode);

    let result;
    let failure;

    transaction.oncomplete = () => {
      resolve(result);
    };

    transaction.onabort = () => {
      reject(
        failure ||
        transaction.error ||
        new Error('Outbox transaction aborted')
      );
    };

    function abort(error) {
      failure = error;

      try {
        transaction.abort();
      } catch {
        reject(error);
      }
    }

    function watch(request, callback) {
      request.onsuccess = () => {
        try {
          callback(request.result);
        } catch (error) {
          abort(error);
        }
      };
    }

    function finish(value) {
      result = value;
    }

    try {
      action(
        transaction.objectStore(STORE),
        watch,
        finish
      );
    } catch (error) {
      abort(error);
    }
  });
}

export async function openOutboxRepository({
  factory = globalThis.indexedDB,
  databaseName = OUTBOX_DATABASE_NAME,
  keyRange = globalThis.IDBKeyRange
} = {}) {
  const database = await openDatabase(
    factory,
    databaseName
  );

  async function enqueue(input) {
    const draft = await validateBinaryDraft(
      input,
      validateJsonDraft
    );
    const scopeKey = outboxScopeKey(draft);

    return transact(
      database,
      'readwrite',
      (store, watch, finish) => {
        const existing = store.index(ID_INDEX).get([
          scopeKey,
          draft.operationId
        ]);

        watch(existing, previous => {
          if (previous !== undefined) {
            if (
              previous.type !== draft.type ||
              !equalPayload(previous.payload, draft.payload)
            ) {
              throw new Error(
                'Operation ID already exists with different payload'
              );
            }

            // Preserve the original sequence and lifecycle state.
            finish(previous);
            return;
          }

          const record = {
            ...draft,
            scopeKey,
            status: 'pending',
            attempts: 0,
            reconciliationAttempts: 0,
            revision: 0,
            updatedAt: draft.createdAt,
            nextAttemptAt: null,
            receipt: null,
            failure: null
          };

          watch(store.add(record), sequence => {
            finish({
              ...record,
              sequence
            });
          });
        });
      }
    );
  }

  async function get(scope, operationId) {
    const scopeKey = outboxScopeKey(scope);

    if (
      typeof operationId !== 'string' ||
      !operationId.trim()
    ) {
      throw new TypeError('Invalid operation identifier');
    }

    return transact(
      database,
      'readonly',
      (store, watch, finish) => {
        watch(
          store.index(ID_INDEX).get([
            scopeKey,
            operationId
          ]),
          record => finish(record ?? null)
        );
      }
    );
  }

  async function list(scope) {
    const scopeKey = outboxScopeKey(scope);

    return transact(
      database,
      'readonly',
      (store, watch, finish) => {
        watch(
          store.index(SCOPE_INDEX).getAll(scopeKey),
          records => {
            finish(
              records.sort(
                (first, second) =>
                  first.sequence - second.sequence
              )
            );
          }
        );
      }
    );
  }

  // Other membership scopes (including pre-upgrade unscoped entries) are
  // retained without exposing their payloads or re-authorizing them. Range is
  // limited to the exact project, authenticated account and household prefix.
  async function quarantinedCount(scope) {
    const active = createOutboxScope(scope.projectScope, scope.userId, scope.householdId, scope.membershipId);
    if (!active.membershipId) return 0;
    const base = outboxScopeKey(createOutboxScope(active.projectScope, active.userId, active.householdId));
    const prefix = base.slice(0, -1);
    const activeKey = outboxScopeKey(active);
    if (!keyRange) throw new Error('Outbox scope inspection unavailable');
    return transact(database, 'readonly', (store, watch, finish) => {
      watch(store.index(SCOPE_INDEX).getAll(keyRange.bound(prefix, prefix + '\uffff')), records => {
        finish(records.filter(record => record.scopeKey !== activeKey && record.status !== 'completed').length);
      });
    });
  }

  // Compare-and-swap prevents a stale reader from replacing
  // a lifecycle transition committed by another connection.
  async function transition(
    scope,
    operationId,
    expectedRevision,
    event
  ) {
    const scopeKey = outboxScopeKey(scope);

    if (
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0
    ) {
      throw new TypeError('Invalid expected revision');
    }

    return transact(
      database,
      'readwrite',
      (store, watch, finish) => {
        watch(
          store.index(ID_INDEX).get([
            scopeKey,
            operationId
          ]),
          record => {
            if (!record) {
              throw new Error('Outbox operation not found');
            }

            if (record.revision !== expectedRevision) {
              throw new Error('Outbox revision conflict');
            }

            const { attachmentBlobs, ...jsonRecord } = record;

            const transitioned = transitionOperation(
              jsonRecord,
              event
            );

            const next =
              transitioned.status !== 'completed' &&
              attachmentBlobs
                ? {
                    ...transitioned,
                    attachmentBlobs
                  }
                : transitioned;

            watch(store.put(next), () => finish(next));
          }
        );
      }
    );
  }

  async function discardRejectedQueue(scope, reviewed) {
    const scopeKey = outboxScopeKey(scope);

    return transact(
      database,
      'readwrite',
      (store, watch, finish) => {
        watch(
          store.index(SCOPE_INDEX).getAll(scopeKey),
          records => {
            assertDiscardableQueue(records, reviewed);

            const rejected = unfinishedOperations(
              records
            );

            for (const record of rejected) {
              store.delete(record.sequence);
            }

            // The promise resolves only after the
            // complete deletion transaction commits.
            finish(rejected.length);
          }
        );
      }
    );
  }

  function close() {
    database.close();
  }

  return Object.freeze({
    enqueue,
    get,
    list,
    quarantinedCount,
    transition,
    discardRejectedQueue,
    close
  });
}
