import { i18n } from '../../src/i18n/index.js';
import { expect, test } from 'vitest';
import { createKitchenPreview } from '../../src/features/inventory/kitchenLayoutPreview.js';
import { assertKitchenLayout } from '../../src/features/inventory/kitchenLayoutRules.js';

test('the example sink sits on a base cabinet without overlaps or inventory mappings', () => {
  const layout = createKitchenPreview();
  expect(assertKitchenLayout(layout)).toBe(layout);
  const furniture = layout.walls[0].furniture;
  const sink = furniture.find(item => item.type === 'sink');
  expect(sink).toBeDefined();
  const base = furniture.find(item => item.type === 'lower-cabinet' &&
    item.x === sink.x && item.width === sink.width && item.y === sink.y + sink.height);
  expect(base).toBeDefined();
  expect(layout.walls.flatMap(wall => wall.furniture).every(item => item.locationId === null)).toBe(true);
});

test('sample names follow the locale while preview geometry and identities remain stable', () => {
  const german = createKitchenPreview(i18n.forLocale('de').t);
  const spanish = createKitchenPreview(i18n.forLocale('es').t);
  const english = createKitchenPreview(i18n.forLocale('en').t);
  expect(spanish.walls[0].name).toBe('Pared de cocina 1');
  expect(spanish.walls[0].furniture[0].name).toBe('Armario de pared');
  expect(english.walls[0].name).toBe('Kitchen wall 1');
  const strip = layout => ({ ...layout, walls: layout.walls.map(({ name: _name, furniture, ...wall }) =>
    ({ ...wall, furniture: furniture.map(({ name: _label, ...item }) => item) })) });
  expect(strip(german)).toEqual(strip(spanish));
  expect(strip(german)).toEqual(strip(english));
});
