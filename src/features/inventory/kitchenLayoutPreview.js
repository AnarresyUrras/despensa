import { defaultTranslator } from '../../i18n/index.js';
import { furnitureLabel } from './kitchenLocale.js';
import { addKitchenFurniture, addKitchenWall, createKitchenLayout } from './kitchenLayoutRules.js';

// A deliberately unmapped example. It is not a household layout and must never
// be saved automatically or inferred from existing category names.
export function createKitchenPreview(t = defaultTranslator.t) {
  let sequence = 0;
  const makeId = () => `preview-${++sequence}`;
  let layout = createKitchenLayout(makeId);
  layout = addKitchenWall(layout, { name: t('inventory.kitchen.defaultWall', { number: 1 }), width: 24, height: 14 }, makeId);
  layout = addKitchenWall(layout, { name: t('inventory.kitchen.defaultWall', { number: 2 }), width: 24, height: 14 }, makeId);
  const furniture = [
    [
      [null, 'upper-cabinet', '#E3D4B9', 1, 1, 7, 4],
      [null, 'hood', '#D8E3E4', 9, 1, 5, 4],
      [null, 'upper-cabinet', '#DCEBDD', 15, 1, 4, 4],
      [null, 'refrigerator', '#D8E3E4', 20, 1, 4, 12],
      [null, 'countertop', '#AD9E82', 1, 8, 12, 1],
      [null, 'oven', '#455A50', 1, 9, 6, 4],
      [null, 'lower-cabinet', '#E3D4B9', 7, 9, 6, 4],
      [2, 'lower-cabinet', '#E3D4B9', 13, 9, 6, 4],
      [null, 'sink', '#D8E3E4', 13, 7, 6, 2]
    ],
    [
      [null, 'tall-cabinet', '#E3D4B9', 1, 1, 6, 12],
      [null, 'window', '#D8E3E4', 8, 1, 9, 5],
      [null, 'shelf', '#DCEBDD', 18, 1, 5, 5],
      [null, 'countertop', '#AD9E82', 8, 8, 15, 1],
      [null, 'drawer', '#E3D4B9', 8, 9, 7, 4],
      [null, 'lower-cabinet', '#DCEBDD', 15, 9, 8, 4]
    ]
  ];
  for (const [index, items] of furniture.entries()) {
    for (const [suffix, type, color, x, y, width, height] of items) {
      const label = furnitureLabel(t, type);
      const name = suffix ? `${label} ${suffix}` : label;
      layout = addKitchenFurniture(layout, layout.walls[index].id,
        { name, type, color, x, y, width, height }, [], makeId);
    }
  }
  return layout;
}
