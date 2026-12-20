import { defaultTranslator } from '../../i18n/index.js';

export const shoppingFields = (t = defaultTranslator.t) => [
  ['name', t('shopping.field.name'), 'text'],
  ['qty', t('shopping.field.qty'), 'number']
];
