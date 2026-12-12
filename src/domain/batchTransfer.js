import { optionalDate, requireCount, requireId } from './batchValidation.js';

function indexBatches(batches, entityKey, fields) {
  const byId = new Map();
  const entityIds = new Set();
  for (const batch of batches) {
    requireId(batch.id);
    entityIds.add(requireId(batch[entityKey]));
    if (byId.has(batch.id)) throw new RangeError('Duplicate batch identifier');
    for (const field of fields) requireCount(batch[field]);
    if (!Number.isSafeInteger(batch[fields[0]] + batch[fields[1]])) {
      throw new RangeError('Invalid total quantity');
    }
    byId.set(batch.id, batch);
  }
  return { byId, entityIds };
}

function reservedByBatch(byId, reservations) {
  const totals = new Map();
  for (const reservation of reservations) {
    const source = byId.get(requireId(reservation.batchId));
    if (!source) throw new RangeError('Reservation refers to an unknown batch');
    const previous = totals.get(source.id) || { medium: 0, small: 0 };
    const medium = previous.medium + requireCount(reservation.medium);
    const small = previous.small + requireCount(reservation.small);
    if (medium > source.medium || small > source.small) {
      throw new RangeError('Reserved portions exceed available batch quantities');
    }
    totals.set(source.id, { medium, small });
  }
  return totals;
}

function transfer(batches, request, entityKey, fields, reservations) {
  const { byId, entityIds } = indexBatches(batches, entityKey, fields);
  const source = byId.get(requireId(request.batchId));
  if (!source) throw new RangeError('Unknown source batch');
  const location = requireId(request.location);
  const isCooked = entityKey === 'recipeId';
  const destination = { location };
  if (isCooked) {
    optionalDate(source.preparedOn);
    optionalDate(source.frozenOn);
    const box = request.box ?? '';
    if (typeof box !== 'string') throw new TypeError('Invalid storage box');
    destination.box = box;
  } else {
    optionalDate(source.expiry);
  }
  if (source.location === location && (!isCooked || (source.box ?? '') === destination.box)) {
    throw new RangeError('Destination is the current storage position');
  }
  const quantities = Object.fromEntries(fields.map(field => [field, requireCount(request[field])]));
  const [first, second] = fields;
  if (!Number.isSafeInteger(quantities[first] + quantities[second]) || quantities[first] + quantities[second] === 0) {
    throw new RangeError('Invalid transfer quantity');
  }
  if (fields.some(field => quantities[field] > source[field])) {
    throw new RangeError('Transfer exceeds source quantities');
  }
  const reserved = isCooked ? reservedByBatch(byId, reservations).get(source.id) : null;
  const whole = fields.every(field => quantities[field] === source[field]);
  // Whole moves keep the batch ID, including any reservation references.
  if (whole) return batches.map(batch => batch.id === source.id ? { ...batch, ...destination } : batch);

  // Partial moves create a child. Existing reservations remain on the parent.
  if (reserved && fields.some(field => quantities[field] > source[field] - reserved[field])) {
    throw new RangeError('Cannot split reserved portions without reallocation');
  }
  const childId = requireId(request.childId);
  if (byId.has(childId) || entityIds.has(childId)) throw new RangeError('Duplicate batch identifier');
  const remaining = Object.fromEntries(fields.map(field => [field, source[field] - quantities[field]]));
  return [
    ...batches.map(batch => batch.id === source.id ? { ...batch, ...remaining } : batch),
    { ...source, ...destination, ...quantities, id: childId, parentBatchId: source.id }
  ];
}

// Stock counts use the product's canonical unit. No unit conversion is performed.
// Callers must also check child IDs against all other household record kinds.
export function transferStockBatch(batches, request) {
  return transfer(batches, request, 'productId', ['closed', 'opened'], []);
}

// Pass active allocations for the supplied batches, not completed plans.
// Persistence must revalidate these quantities inside the server transaction.
export function transferCookedBatch(batches, request, reservations = []) {
  return transfer(batches, request, 'recipeId', ['medium', 'small'], reservations);
}
