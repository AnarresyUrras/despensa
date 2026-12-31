import {
  createOutboxScope,
  outboxScopeKey
} from './operationContract.js';

import {
  replaceConfirmedRows
} from './confirmedRows.js';

export const SNAPSHOT_DATABASE =
  'vorratsmanager-confirmed-snapshots';

export const SNAPSHOT_SCHEMA_VERSION = 1;

const STORE = 'snapshots';

function validatedScope(scope) {
  return createOutboxScope(
    scope.projectScope,
    scope.userId,
    scope.householdId,
    scope.membershipId
  );
}

function validateTimestamp(value) {
  if (
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new TypeError('Invalid snapshot timestamp');
  }
}

function openDatabase(factory) {
  return new Promise((resolve, reject) => {
    if (
      !factory ||
      typeof factory.open !== 'function'
    ) {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }

    const request = factory.open(
      SNAPSHOT_DATABASE,
      SNAPSHOT_SCHEMA_VERSION
    );

    let abandoned = false;

    request.onupgradeneeded = event => {
      if (abandoned || event.oldVersion !== 0) {
        request.transaction.abort();
        return;
      }

      request.result.createObjectStore(STORE, {
        keyPath: 'scopeKey'
      });
    };

    request.onerror = () => {
      reject(
        request.error ||
        new Error('Snapshot database open failed')
      );
    };

    request.onblocked = () => {
      abandoned = true;

      reject(
        new Error('Snapshot database upgrade blocked')
      );
    };

    request.onsuccess = () => {
      const database = request.result;

      if (abandoned) {
        database.close();
        return;
      }

      database.onversionchange = () => database.close();

      resolve(database);
    };
  });
}

async function transact(factory, mode, action) {
  const database = await openDatabase(factory);

  try {
    return await new Promise((resolve, reject) => {
      const transaction = mode === 'readwrite'
        ? database.transaction(
            STORE,
            mode,
            { durability: 'strict' }
          )
        : database.transaction(STORE, mode);

      let result;
      let failure;

      transaction.oncomplete = () => resolve(result);

      transaction.onabort = () => {
        reject(
          failure ||
          transaction.error ||
          new Error('Snapshot transaction aborted')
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
  } finally {
    database.close();
  }
}

function validateStoredSnapshot(record, owner) {
  if (
    !record ||
    record.schemaVersion !== SNAPSHOT_SCHEMA_VERSION ||
    record.scopeKey !== outboxScopeKey(owner) ||
    outboxScopeKey(record) !== outboxScopeKey(owner)
  ) {
    throw new Error('Invalid offline snapshot scope or version');
  }

  validateTimestamp(record.observedAt);

  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    scopeKey: outboxScopeKey(owner),
    ...owner,
    observedAt: record.observedAt,
    rows: replaceConfirmedRows(record.rows)
  };
}

// Only complete, authorized server scans may call this.
// A snapshot is historical data, not proof of current
// authentication or household membership.
export async function saveOfflineSnapshot(
  scope,
  rows,
  {
    factory = globalThis.indexedDB,
    observedAt = Date.now()
  } = {}
) {
  const owner = validatedScope(scope);

  validateTimestamp(observedAt);

  const snapshot = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    scopeKey: outboxScopeKey(owner),
    ...owner,
    observedAt,
    rows: replaceConfirmedRows(rows)
  };

  return transact(
    factory,
    'readwrite',
    (store, watch, finish) => {
      watch(
        store.get(snapshot.scopeKey),
        previous => {
          if (previous !== undefined) {
            const saved = validateStoredSnapshot(
              previous,
              owner
            );

            // Do not replace a more recently observed
            // snapshot with a delayed older scan.
            if (saved.observedAt > observedAt) {
              finish(false);
              return;
            }
          }

          watch(
            store.put(snapshot),
            () => finish(true)
          );
        }
      );
    }
  );
}

export async function readOfflineSnapshot(
  scope,
  {
    factory = globalThis.indexedDB
  } = {}
) {
  const owner = validatedScope(scope);

  return transact(
    factory,
    'readonly',
    (store, watch, finish) => {
      watch(
        store.get(outboxScopeKey(owner)),
        record => {
          finish(
            record === undefined
              ? null
              : validateStoredSnapshot(record, owner)
          );
        }
      );
    }
  );
}
