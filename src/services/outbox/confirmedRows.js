import {
  KEY_BY_KIND
} from '../../domain/householdData.js';

import { isNormalizedStorageRow } from '../../domain/normalizedHousehold.js';

import {
  cloneOperationPayload
} from './operationContract.js';

function cloneRow(row) {
  if (
    !row ||
    typeof row.id !== 'string' ||
    !row.id.trim() ||
    !Object.hasOwn(KEY_BY_KIND, row.kind) ||
    isNormalizedStorageRow(row)
  ) {
    throw new TypeError('Invalid confirmed row');
  }

  const data = cloneOperationPayload(row.data);

  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    data.id !== row.id
  ) {
    throw new TypeError('Confirmed row identity mismatch');
  }

  return {
    id: row.id,
    kind: row.kind,
    data
  };
}

function indexRows(rows) {
  if (!Array.isArray(rows)) {
    throw new TypeError('Invalid confirmed rows');
  }

  const index = new Map();

  for (const row of rows) {
    const copy = cloneRow(row);

    if (index.has(copy.id)) {
      throw new TypeError('Duplicate confirmed row ID');
    }

    index.set(copy.id, copy);
  }

  return index;
}

export function replaceConfirmedRows(rows) {
  return [...indexRows(rows).values()];
}

export function mergeConfirmedRows(
  previous,
  {
    upserts = [],
    deletedIds = []
  } = {}
) {
  // A partial response cannot establish a complete snapshot.
  if (previous === null) {
    return null;
  }

  const index = indexRows(previous);
  const incoming = indexRows(upserts);

  if (
    !Array.isArray(deletedIds) ||
    deletedIds.some(
      id => typeof id !== 'string' || !id.trim()
    )
  ) {
    throw new TypeError('Invalid deleted record identities');
  }

  const deleted = new Set(deletedIds);

  for (const id of incoming.keys()) {
    if (deleted.has(id)) {
      throw new TypeError(
        'Record cannot be updated and deleted together'
      );
    }
  }

  for (const [id, row] of incoming) {
    const existing = index.get(id);

    if (existing && existing.kind !== row.kind) {
      throw new TypeError('Confirmed record kind changed');
    }

    // Existing records retain their insertion order.
    index.set(id, row);
  }

  for (const id of deleted) {
    index.delete(id);
  }

  return [...index.values()];
}

// A snapshot belongs to the verified household cache scope.
// An absent or different cache key must invalidate access.
export function updateConfirmedSnapshot(
  previous,
  cacheKey,
  change
) {
  if (!cacheKey || !change) {
    return null;
  }

  if (Object.hasOwn(change, 'replaceRows')) {
    return {
      cacheKey,
      rows: replaceConfirmedRows(change.replaceRows)
    };
  }

  if (
    !previous ||
    previous.cacheKey !== cacheKey
  ) {
    return null;
  }

  return {
    cacheKey,
    rows: mergeConfirmedRows(
      previous.rows,
      change
    )
  };
}

export function readConfirmedSnapshot(
  snapshot,
  cacheKey
) {
  if (
    !cacheKey ||
    !snapshot ||
    snapshot.cacheKey !== cacheKey
  ) {
    return null;
  }

  return replaceConfirmedRows(snapshot.rows);
}
