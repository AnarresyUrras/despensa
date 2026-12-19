const PACKAGE_UNITS = new Map([
  ['g', { unit: 'g', factor: 1 }],
  ['kg', { unit: 'g', factor: 1000 }],
  ['ml', { unit: 'ml', factor: 1 }],
  ['l', { unit: 'ml', factor: 1000 }],
  ['stk', { unit: 'Stk', factor: 1 }],
  ['stück', { unit: 'Stk', factor: 1 }]
]);

function numericValue(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value !== 'string') return null;

  const text = value.trim();

  if (!/^[+-]?\d+(?:[.,]\d+)?$/u.test(text)) {
    return null;
  }

  const number = Number(text.replace(',', '.'));

  return Number.isFinite(number) ? number : null;
}

function positiveNumber(value) {
  const number = numericValue(value);

  return number !== null && number > 0
    ? number
    : null;
}

function packageCount(value) {
  const number = numericValue(value);

  return Number.isSafeInteger(number) && number >= 0
    ? number
    : null;
}

function validQuantity(value) {
  return Number.isFinite(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER;
}

export function normalizePackageMetadata(stock = {}) {
  const size = positiveNumber(stock.packSize);

  const conversion = PACKAGE_UNITS.get(
    String(stock.packUnit ?? '').trim().toLowerCase()
  );

  const unknown = {
    packSize: null,
    packUnit: null
  };

  if (size === null || !conversion) {
    return unknown;
  }

  const packSize = size * conversion.factor;
  const packUnit = conversion.unit;

  if (
    !validQuantity(packSize) ||
    packSize <= 0 ||
    (packUnit === 'Stk' && !Number.isSafeInteger(packSize))
  ) {
    return unknown;
  }

  return {
    packSize,
    packUnit
  };
}

export function remainingFromPercentage(
  packSize,
  opened,
  percent
) {
  const size = positiveNumber(packSize);
  const count = packageCount(opened);
  const percentage = numericValue(percent);

  if (
    size === null ||
    count === null ||
    percentage === null ||
    percentage < 0 ||
    percentage > 100
  ) {
    return null;
  }

  const capacity = size * count;

  if (!validQuantity(capacity)) return null;

  return capacity * (percentage / 100);
}

export function percentageFromRemaining(
  packSize,
  opened,
  remaining
) {
  const size = positiveNumber(packSize);
  const count = packageCount(opened);
  const quantity = numericValue(remaining);

  if (
    size === null ||
    count === null ||
    count === 0 ||
    quantity === null ||
    quantity < 0
  ) {
    return null;
  }

  const capacity = size * count;

  if (
    !validQuantity(capacity) ||
    quantity > capacity
  ) {
    return null;
  }

  return (quantity / capacity) * 100;
}

export function getAvailableQuantity(stock = {}) {
  const { packSize, packUnit } =
    normalizePackageMetadata(stock);

  const closed = packageCount(stock.closed);
  const opened = packageCount(stock.opened);

  const result = (
    status,
    quantity = null,
    unit = null,
    estimated = false
  ) => ({
    status,
    quantity,
    unit,
    estimated
  });

  if (closed === null || opened === null) {
    return result('invalid');
  }

  if (packSize === null || packUnit === null) {
    return result('unknown');
  }

  const closedQuantity = closed * packSize;
  const openedCapacity = opened * packSize;

  if (
    !validQuantity(closedQuantity) ||
    !validQuantity(openedCapacity) ||
    !validQuantity(closedQuantity + openedCapacity)
  ) {
    return result('invalid');
  }

  if (opened === 0) {
    return result('known', closedQuantity, packUnit);
  }

  if (
    stock.openedRemaining === null ||
    stock.openedRemaining === undefined ||
    stock.openedRemaining === ''
  ) {
    return result('partial', closedQuantity, packUnit);
  }

  const remaining = numericValue(stock.openedRemaining);

  if (
    remaining === null ||
    remaining < 0 ||
    remaining > openedCapacity ||
    (packUnit === 'Stk' && !Number.isSafeInteger(remaining))
  ) {
    return result('invalid');
  }

  return result(
    'known',
    closedQuantity + remaining,
    packUnit,
    stock.remainingEstimated === true
  );
}

export function consumeStockPackage(stock, field) {
  if (
    !stock ||
    !['closed', 'opened'].includes(field)
  ) {
    return stock;
  }

  const count = packageCount(stock[field]);

  if (count === null || count === 0) {
    return stock;
  }

  const next = {
    ...stock,
    [field]: count - 1
  };

  if (field === 'opened') {
    const hasRemainingMetadata =
      Object.hasOwn(stock, 'openedRemaining') ||
      Object.hasOwn(stock, 'remainingEstimated');

    if (hasRemainingMetadata) {
      next.openedRemaining = null;
      next.remainingEstimated = false;
    }
  }

  return next;
}
