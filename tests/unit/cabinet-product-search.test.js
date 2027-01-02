import { expect, test } from 'vitest';
import { filterCabinetProducts } from '../../src/features/inventory/inventoryPresentation.js';

const items = [
  { id: 'z', name: 'Zitronen' }, { id: 'c', name: 'Äpfel' }, { id: 'b', name: 'Bohnen' },
  { id: 'a', name: 'Bohnen' }, { id: 'p10', name: 'Pasta 10' }, { id: 'p2', name: 'Pasta 2' }
];

test('sorts cabinet products by localized name, not stored ordering, with stable placement identity', () => {
  const original = structuredClone(items);
  expect(filterCabinetProducts(items, '', () => false, 'de-DE').items.map(x => x.id)).toEqual(['c', 'a', 'b', 'p2', 'p10', 'z']);
  expect(items).toEqual(original);
});

test('filters names case and accent insensitively and sorts matches; keeps an active editor without counting it as a match', () => {
  expect(filterCabinetProducts(items, ' APF ', () => false, 'de-DE')).toEqual({ items: [items[1]], matchCount: 1 });
  expect(filterCabinetProducts(items, 'pasta', x => x === 'z', 'de-DE')).toEqual({ items: [items[5], items[4], items[0]], matchCount: 2 });
  expect(filterCabinetProducts(items, 'nicht da', () => false, 'de-DE')).toEqual({ items: [], matchCount: 0 });
});
