// Temporary German presentation fallback until the internationalization ticket.
// All location identity and type decisions use stable IDs or language-independent types.
export function translateStorageLocationGerman(key, values = {}) {
  switch (key) {
    case 'locations.cabinet':
      return 'Schrank ' + values.number;
    case 'locations.refrigerator':
      return 'Kühlschrank';
    default:
      throw new TypeError('Unknown storage location translation key: ' + key);
  }
}
