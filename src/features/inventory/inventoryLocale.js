import { useAppLocale } from '../../i18n/appLocale.js';
import { createContext, useContext } from 'react';

export const InventoryLocale = createContext(null);

export function useInventoryLocale() {
  const app = useAppLocale();
  return useContext(InventoryLocale) ?? app;
}

const quantityOptions = { useGrouping: false, maximumSignificantDigits: 17 };
export function inventoryQuantity(formats, value) {
  return Number.isFinite(value) ? formats.formatNumber(value, quantityOptions) : String(value ?? '');
}

const validationKeys = Object.freeze({
  stockPlacementBox: 'inventory.validation.box',
  consumptionIntegers: 'inventory.consumption.validationIntegers',
  consumptionFields: 'inventory.consumption.validationFields',
  consumptionOffline: 'inventory.consumption.validationOffline',
});

export function inventoryValidationText(error, t) {
  return Object.hasOwn(validationKeys, error.code) ? t(validationKeys[error.code]) : error.message;
}

// Browser validity states are language-neutral; the native tooltip is not.
export function localizeConstraint(event, t) {
  const field = event.target;
  if (typeof field.setCustomValidity !== 'function') return;
  field.setCustomValidity('');
  const validity = field.validity;
  if (validity.valid) return;
  const key = validity.valueMissing ? 'requiredField'
    : validity.rangeUnderflow ? 'minimumField'
    : validity.rangeOverflow ? 'maximumField' : 'invalidField';
  field.setCustomValidity(t('inventory.validation.' + key, { min: field.min, max: field.max }));
}

export function clearConstraint(event) {
  event.target.setCustomValidity?.('');
}
