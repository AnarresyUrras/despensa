import { CATALOG_UNITS } from '../../constants/units.js';

export const catalogFields = cats => [
  ['name', 'Name', 'text'],
  ['packSize', 'Packungsgröße', 'number'],
  ['unit', 'Einheit', 'select', CATALOG_UNITS],
  ['usualPrice', 'Üblicher Preis (€)', 'number'],
  ['bestPrice', 'Bester Preis (€)', 'number'],
  ['targetPrice', 'Zielpreis (€)', 'number'],
  ['defaultLocation', 'Üblicher Lagerort', 'select', cats]
];
