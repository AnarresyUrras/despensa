import {
  OPERATION_TYPES,
  cloneOperationPayload
} from './operationContract.js';

import {
  replaceConfirmedRows
} from './confirmedRows.js';

function canonical(value) {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map(
        key => [key, canonical(value[key])]
      )
    );
  }

  return value;
}

function equal(first, second) {
  return JSON.stringify(canonical(first)) ===
    JSON.stringify(canonical(second));
}

function applyMutation(index, request) {
  const next = new Map(index);

  for (const change of request.p_payload.changes) {
    const current = next.get(change.id);

    if (change.expected === null) {
      if (current) return null;
    } else if (
      !current ||
      current.kind !== change.kind ||
      !equal(current.data, change.expected)
    ) {
      return null;
    }

    if (change.next === null) {
      next.delete(change.id);
    } else {
      next.set(change.id, {
        id: change.id,
        kind: change.kind,
        data: cloneOperationPayload(change.next)
      });
    }
  }

  return next;
}

function validQuantity(value) {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER;
}

function applyAdjustment(index, request) {
  const row = index.get(request.p_item_id);

  if (!row) return null;

  const data = cloneOperationPayload(row.data);
  const delta = request.p_delta;
  const quantity = request.p_quantity;

  if (!Number.isSafeInteger(delta) || delta === 0) {
    return null;
  }

  if (
    row.kind === 'stock' &&
    ['closed', 'opened'].includes(quantity)
  ) {
    if (
      !validQuantity(data.closed) ||
      !validQuantity(data.opened) ||
      !validQuantity(data[quantity] + delta)
    ) {
      return null;
    }

    data[quantity] += delta;
  } else if (
    row.kind === 'meal' &&
    ['M', 'S'].includes(quantity)
  ) {
    if (data.portionLocations !== undefined) return null;
    const total = data.portions;
    const small = data.small ?? 0;

    if (
      !Number.isSafeInteger(total) ||
      !Number.isSafeInteger(small) ||
      small < 0 ||
      total < small
    ) {
      return null;
    }

    const available =
      quantity === 'S' ? small : total - small;

    if (
      available + delta < 0 ||
      !Number.isSafeInteger(total + delta) ||
      total + delta < 0
    ) {
      return null;
    }

    data.portions = total + delta;
    data.small = small + (
      quantity === 'S' ? delta : 0
    );
  } else {
    return null;
  }

  const next = new Map(index);

  next.set(row.id, {
    ...row,
    data
  });

  // Movement history remains authoritative.
  // Never fabricate a server-confirmed log record.
  return next;
}

export function projectPendingRows(
  confirmedRows,
  operations
) {
  let index = new Map(
    replaceConfirmedRows(confirmedRows).map(
      row => [row.id, row]
    )
  );

  const projectedIds = [];

  const pending = operations
    .filter(record => record.status !== 'completed')
    .sort((a, b) => a.sequence - b.sequence);

  let blockedBy = null;

  for (const record of pending) {
    // Only never-dispatched intentions are safe to project.
    // A manually reset retry can also be pending, but its
    // revision is no longer zero.
    if (
      record.status !== 'pending' ||
      record.attempts !== 0 ||
      record.revision !== 0 ||
      Boolean(record.payload.attachments?.length)
    ) {
      blockedBy = record.operationId;
      break;
    }

    let next;

    if (
      record.type === OPERATION_TYPES.HOUSEHOLD_MUTATION
    ) {
      next = applyMutation(
        index,
        record.payload.request
      );
    } else if (
      record.type === OPERATION_TYPES.INVENTORY_ADJUSTMENT
    ) {
      next = applyAdjustment(
        index,
        record.payload.request
      );
    } else {
      // Complex workflows depend on authoritative server
      // quantities and receipts. Do not guess their effects.
      next = null;
    }

    if (!next) {
      blockedBy = record.operationId;
      break;
    }

    index = next;
    projectedIds.push(record.operationId);
  }

  return {
    rows: [...index.values()],
    projectedIds,
    pendingCount: pending.length,
    blockedBy,
    queueable: blockedBy === null
  };
}
