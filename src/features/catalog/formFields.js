import { CATALOG_UNITS } from '../../constants/units.js';
import { defaultTranslator } from '../../i18n/index.js';

export const catalogFields = (locations, t = defaultTranslator.t) => [
  ['name', t('catalog.field.name'), 'text'],
  ['packSize', t('catalog.field.packSize'), 'number'],
  ['unit', t('catalog.field.unit'), 'select', CATALOG_UNITS],
  ['usualPrice', t('catalog.field.usualPrice'), 'number'],
  ['bestPrice', t('catalog.field.bestPrice'), 'number'],
  ['targetPrice', t('catalog.field.targetPrice'), 'number'],
  ['defaultLocationId', t('catalog.field.location'), 'location', locations]
];
