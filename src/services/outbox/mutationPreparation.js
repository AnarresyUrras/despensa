import {
  KINDS,
  KEY_BY_KIND,
  fromRows
} from '../../domain/householdData.js';

import {
  cloneOperationPayload,
  createHouseholdMutationOutboxDraft
} from './operationContract.js';

// normalize() may introduce these optional properties
// with an undefined value for legacy records.
const optionalUndefinedFields = new Set([
  'location',
  'unit',
  'defaultLocation'
]);

function requireRecord(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof value.id !== 'string' ||
    !value.id.trim()
  ) {
    throw new TypeError('Invalid household record');
  }
}

function sameJson(first, second) {
  if (first === second) {
    return true;
  }

  if (
    first === null ||
    second === null ||
    typeof first !== 'object' ||
    typeof second !== 'object'
  ) {
    return false;
  }

  if (Array.isArray(first) !== Array.isArray(second)) {
    return false;
  }

  if (Array.isArray(first)) {
    return first.length === second.length &&
      first.every(
        (value, index) => sameJson(value, second[index])
      );
  }

  const keys = Object.keys(first);

  return keys.length === Object.keys(second).length &&
    keys.every(key =>
      Object.hasOwn(second, key) &&
      sameJson(first[key], second[key])
    );
}

function cloneViewRecord(record) {
  requireRecord(record);

  // The domain normalizer introduces a small set of
  // optional undefined fields. They are not JSON values.
  const entries = Object.entries(record).filter(
    ([key, value]) =>
      value !== undefined ||
      !optionalUndefinedFields.has(key)
  );

  return cloneOperationPayload(
    Object.fromEntries(entries)
  );
}

function indexRawRows(rows) {
  if (!Array.isArray(rows)) {
    throw new TypeError('Invalid confirmed household rows');
  }

  const index = new Map();

  for (const row of rows) {
    if (
      !row ||
      typeof row.id !== 'string' ||
      !row.id.trim() ||
      !Object.hasOwn(KEY_BY_KIND, row.kind)
    ) {
      throw new TypeError('Invalid confirmed row identity');
    }

    const data = cloneOperationPayload(row.data);

    requireRecord(data);

    if (data.id !== row.id) {
      throw new TypeError('Confirmed row identity mismatch');
    }

    if (index.has(row.id)) {
      throw new TypeError('Duplicate confirmed row ID');
    }

    index.set(row.id, {
      id: row.id,
      kind: row.kind,
      data
    });
  }

  return index;
}

function indexView(view) {
  if (
    !view ||
    typeof view !== 'object' ||
    Array.isArray(view)
  ) {
    throw new TypeError('Invalid household view');
  }

  const index = new Map();

  for (const [key, kind] of Object.entries(KINDS)) {
    if (!Array.isArray(view[key])) {
      throw new TypeError('Missing household list: ' + key);
    }

    for (const record of view[key]) {
      const data = cloneViewRecord(record);

      if (index.has(data.id)) {
        throw new TypeError('Duplicate household record ID');
      }

      index.set(data.id, {
        id: data.id,
        kind,
        data
      });
    }
  }

  return index;
}

function assertMatchingView(rawIndex, actualViewIndex) {
  const normalized = fromRows(
    [...rawIndex.values()].map(
      row => cloneOperationPayload(row)
    )
  );

  const expectedViewIndex = indexView(normalized);

  if (expectedViewIndex.size !== actualViewIndex.size) {
    throw new Error(
      'Confirmed rows and household view do not match'
    );
  }

  for (const [id, expected] of expectedViewIndex) {
    const actual = actualViewIndex.get(id);

    if (
      !actual ||
      actual.kind !== expected.kind ||
      !sameJson(actual.data, expected.data)
    ) {
      throw new Error(
        'Confirmed rows and household view do not match'
      );
    }
  }
}

function patchRawRecord(raw, before, after) {
  const fields = new Map(Object.entries(raw));

  const keys = new Set([
    ...Object.keys(before),
    ...Object.keys(after)
  ]);

  for (const key of keys) {
    const hadBefore = Object.hasOwn(before, key);
    const hasAfter = Object.hasOwn(after, key);

    if (
      hadBefore === hasAfter &&
      sameJson(before[key], after[key])
    ) {
      continue;
    }

    if (!hasAfter) {
      fields.delete(key);
    } else {
      fields.set(
        key,
        cloneOperationPayload(after[key])
      );
    }
  }

  return cloneOperationPayload(
    Object.fromEntries(fields)
  );
}

// Capture the raw server state and the matching UI view
// together, before running a user mutation.
//
// The captured maps are private. Later Realtime updates
// must not silently replace the operation's preconditions.
export function captureMutationBase(
  confirmedRows,
  confirmedView
) {
  const rawIndex = indexRawRows(confirmedRows);
  const beforeIndex = indexView(confirmedView);

  assertMatchingView(rawIndex, beforeIndex);

  function prepareChanges(nextView) {
    const afterIndex = indexView(nextView);
    const changes = [];

    for (const [id, after] of afterIndex) {
      const before = beforeIndex.get(id);

      if (!before) {
        changes.push({
          id,
          kind: after.kind,
          expected: null,
          next: cloneOperationPayload(after.data)
        });

        continue;
      }

      if (before.kind !== after.kind) {
        throw new Error('Household record kind changed');
      }

      if (sameJson(before.data, after.data)) {
        continue;
      }

      const original = rawIndex.get(id);

      if (!original) {
        throw new Error('Original confirmed record missing');
      }

      const next = patchRawRecord(
        original.data,
        before.data,
        after.data
      );

      if (!sameJson(original.data, next)) {
        changes.push({
          id,
          kind: original.kind,
          expected: cloneOperationPayload(original.data),
          next
        });
      }
    }

    for (const [id, original] of rawIndex) {
      if (!afterIndex.has(id)) {
        changes.push({
          id,
          kind: original.kind,
          expected: cloneOperationPayload(original.data),
          next: null
        });
      }
    }

    return changes.sort((first, second) =>
      first.id < second.id
        ? -1
        : first.id > second.id
          ? 1
          : 0
    );
  }

  function prepareDraft(
    scope,
    nextView,
    operationId,
    now
  ) {
    const changes = prepareChanges(nextView);

    if (changes.length === 0) {
      return null;
    }

    return createHouseholdMutationOutboxDraft(
      scope,
      changes,
      operationId,
      now
    );
  }

  return Object.freeze({
    prepareChanges,
    prepareDraft
  });
}
