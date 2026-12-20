import { defaultTranslator } from '../../i18n/index.js';
import { STOCK_UNITS } from '../../constants/units.js';

export const stockFields = (locations, t = defaultTranslator.t) => [
  ['name', t('inventory.form.product'), 'text'],
  ['locationId', t('inventory.form.location'), 'location', locations],
  ['closed', t('inventory.form.closed'), 'number'],
  ['opened', t('inventory.form.opened'), 'number'],
  ['unit', t('inventory.form.unit'), 'select', STOCK_UNITS],
  ['packSize', t('inventory.form.packSize'), 'number'],
  ['packUnit', t('inventory.form.packUnit'), 'select', ['', 'g', 'ml', 'Stk']],
  ['remainingPercent', t('inventory.form.remainingPercent'), 'number'],
  ['expiry', t('inventory.form.expiry'), 'date'],
  ['min', t('inventory.form.minimum'), 'number'],
  ['notes', t('inventory.form.notes'), 'text']
];
