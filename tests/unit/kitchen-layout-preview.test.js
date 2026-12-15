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
