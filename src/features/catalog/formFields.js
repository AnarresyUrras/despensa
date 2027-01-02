import { CATALOG_UNITS } from '../../constants/units.js';
import { defaultTranslator } from '../../i18n/index.js';
import { usualRetailerOptions } from './usualRetailer.js';

export const catalogFields = (locations, t = defaultTranslator.t, retailers = [], currentRetailer) => [
  ['name', t('catalog.field.name'), 'text'],
  ['packSize', t('catalog.field.packSize'), 'number'],
  ['unit', t('catalog.field.unit'), 'select', CATALOG_UNITS],
  ['preparedYieldLiters', t('catalog.field.preparedYieldLiters'), 'number'],
  ['averageItemGrams', t('catalog.field.averageItemGrams'), 'number'],
  ['usualPrice', t('catalog.field.usualPrice'), 'number'],
  ['usualRetailer', t('catalog.field.usualRetailer'), 'select', ['', ...usualRetailerOptions(retailers, currentRetailer)]],
  ['bestPrice', t('catalog.field.bestPrice'), 'number'],
  ['targetPrice', t('catalog.field.targetPrice'), 'number'],
  ['defaultLocationId', t('catalog.field.location'), 'location', locations]
];
