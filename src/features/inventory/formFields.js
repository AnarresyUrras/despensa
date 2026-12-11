import { STOCK_UNITS } from '../../constants/units.js';

export const stockFields = cats => [
  ['name', 'Produkt', 'text'],
  ['location', 'Kategorie', 'select', cats],
  ['closed', 'Geschlossene Packungen', 'number'],
  ['opened', 'Geöffnete Packungen', 'number'],
  ['unit', 'Einheit', 'select', STOCK_UNITS],
  ['expiry', 'MHD', 'date'],
  ['min', 'Mindestbestand (0 = aus)', 'number'],
  ['notes', 'Notizen', 'text']
];
