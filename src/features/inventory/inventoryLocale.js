import { createContext, useContext } from 'react';
import { defaultFormatters, defaultTranslator } from '../../i18n/index.js';

const defaults = { t: defaultTranslator.t, formats: defaultFormatters };
export const InventoryLocale = createContext(defaults);

export function useInventoryLocale() {
  return useContext(InventoryLocale);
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
