import {
  normalizePackageMetadata
} from '../inventory/stockPackageRules.js';

export function parseQuantity(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0
      ? value
      : null;
  }

  if (typeof value !== 'string') return null;

  const text = value.trim();

  const fraction = /^(?:(\d+)\s+)?(\d+)\s*[/⁄]\s*(\d+)$/u.exec(text);

  if (fraction) {
    const whole = Number(fraction[1] || 0);
    const numerator = Number(fraction[2]);
    const denominator = Number(fraction[3]);

    if (denominator === 0) return null;

    const quantity = whole + numerator / denominator;

    return Number.isFinite(quantity) && quantity > 0
      ? quantity
      : null;
  }

  if (!/^\d+(?:[.,]\d+)?$/u.test(text)) {
    return null;
  }

  const quantity = Number(text.replace(',', '.'));

  return Number.isFinite(quantity) && quantity > 0
    ? quantity
    : null;
}

function reviewRequired() {
  return {
    status: 'review-required',
    quantity: null
  };
}

export function convertIngredientQuantity(
  ingredient,
  packageSize,
  targetServings = 1,
  baseServings = 1
) {
  const quantity = parseQuantity(ingredient?.qty);

  if (quantity === null) return reviewRequired();

  const required = normalizePackageMetadata({
    packSize: quantity,
    packUnit: ingredient?.unit
  });

  const available = normalizePackageMetadata({
    packSize: packageSize?.qty,
    packUnit: packageSize?.unit
  });

  if (
    required.packSize === null ||
    available.packSize === null ||
    required.packUnit !== available.packUnit
  ) {
    return reviewRequired();
  }

  // Multiply before dividing so a fractional base package requirement can become a whole package.
  const result = (required.packSize * targetServings) / (available.packSize * baseServings);

  if (
    !Number.isFinite(result) ||
    result <= 0 ||
    result > Number.MAX_SAFE_INTEGER
  ) {
    return reviewRequired();
  }

  return {
    status: 'converted',
    quantity: result
  };
}
