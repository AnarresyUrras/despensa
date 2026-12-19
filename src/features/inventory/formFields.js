import { STOCK_UNITS } from '../../constants/units.js';

export const stockFields = locations => [
  ['name', 'Produkt', 'text'],
  ['locationId', 'Lagerort', 'location', locations],
  ['closed', 'Geschlossene Packungen', 'number'],
  ['opened', 'Geöffnete Packungen', 'number'],
  ['unit', 'Einheit', 'select', STOCK_UNITS],
  ['packSize', 'Füllmenge', 'number'],
  ['packUnit', 'Füllmengeneinheit', 'select', ['', 'g', 'ml', 'Stk']],
  ['remainingPercent', 'Restmenge (%)', 'number'],
  ['expiry', 'MHD', 'date'],
  ['min', 'Mindestbestand (0 = aus)', 'number'],
  ['notes', 'Notizen', 'text']
];
