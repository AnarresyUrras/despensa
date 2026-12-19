// Temporary German compatibility labels, not persisted unit values.
const german = Object.freeze({
  packages: 'Packungen', cans: 'Dosen', jars: 'Gläser', bags: 'Beutel',
  pieces: 'Stück', cartons: 'Kartons'
});

export function translateStockUnitGerman(unit) {
  if (!Object.hasOwn(german, unit)) throw new TypeError('Unknown stock unit');
  return german[unit];
}
