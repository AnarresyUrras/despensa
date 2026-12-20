import { defaultTranslator } from '../../i18n/index.js';
import {
  normalizePackageMetadata,
  remainingFromPercentage,
  percentageFromRemaining
} from './stockPackageRules.js';

function isEmpty(value) {
  return value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '');
}

export function stockPackageFormValues(stock = {}) {
  const { packSize, packUnit } = normalizePackageMetadata(stock);

  const percentage = percentageFromRemaining(
    packSize,
    stock.opened,
    stock.openedRemaining
  );

  return {
    packSize: packSize === null ? '' : String(packSize),
    packUnit: packUnit ?? '',
    remainingPercent: percentage === null
      ? ''
      : String(Number(percentage.toFixed(2)))
  };
}

export function stockPackageFromForm(form = {}, original = null, t = defaultTranslator.t) {
  const { packSize, packUnit } = normalizePackageMetadata(form);

  const unknown = {
    packSize: null,
    packUnit: null,
    openedRemaining: null,
    remainingEstimated: false
  };

  const emptySize = isEmpty(form.packSize);
  const emptyUnit = isEmpty(form.packUnit);
  const emptyPercent = isEmpty(form.remainingPercent);

  if (emptySize && emptyUnit) {
    if (!emptyPercent) {
      throw new Error(t('inventory.validation.packRequired'));
    }

    return unknown;
  }

  if (packSize === null || packUnit === null) {
    throw new Error(t('inventory.validation.packSize'));
  }

  const result = {
    packSize,
    packUnit,
    openedRemaining: null,
    remainingEstimated: false
  };

  const opened = Number(form.opened ?? 0);

  if (
    !Number.isSafeInteger(opened) ||
    opened < 0 ||
    typeof form.opened === 'boolean'
  ) {
    throw new Error(t('inventory.validation.openPackageCount'));
  }

  if (opened === 0 || emptyPercent) {
    return result;
  }

  if (original) {
    const previous = stockPackageFormValues(original);

    // An unchanged percentage is not a new estimate for a changed capacity.
    if (String(form.remainingPercent) === previous.remainingPercent && (
      Number(original.opened) !== opened ||
      String(packSize) !== previous.packSize ||
      packUnit !== previous.packUnit
    )) {
      return result;
    }

    const unchanged =
      String(form.packSize) === previous.packSize &&
      form.packUnit === previous.packUnit &&
      String(form.remainingPercent) === previous.remainingPercent &&
      Number(original.opened) === opened;

    if (unchanged) {
      const remaining = original.openedRemaining;

      if (
        typeof remaining === 'number' &&
        Number.isFinite(remaining) &&
        remaining >= 0 &&
        remaining <= packSize * opened &&
        (packUnit !== 'Stk' || Number.isSafeInteger(remaining))
      ) {
        return {
          ...result,
          openedRemaining: remaining,
          remainingEstimated: original.remainingEstimated === true
        };
      }
    }
  }

  const remaining = remainingFromPercentage(
    packSize,
    opened,
    form.remainingPercent
  );

  if (remaining === null) {
    throw new Error(t('inventory.validation.remainingRange'));
  }

  if (packUnit === 'Stk' && !Number.isSafeInteger(remaining)) {
    throw new Error(t('inventory.validation.remainingPieces'));
  }

  return {
    ...result,
    openedRemaining: remaining,
    remainingEstimated: true
  };
}
