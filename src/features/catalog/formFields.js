import { CATALOG_UNITS } from '../../constants/units.js';

export const catalogFields = locations => [
  ['name', 'Name', 'text'],
  ['packSize', 'Packungsgröße', 'number'],
  ['unit', 'Einheit', 'select', CATALOG_UNITS],
  ['usualPrice', 'Üblicher Preis (€)', 'number'],
  ['bestPrice', 'Bester Preis (€)', 'number'],
  ['targetPrice', 'Zielpreis (€)', 'number'],
  ['defaultLocationId', 'Üblicher Lagerort', 'location', locations]
];
