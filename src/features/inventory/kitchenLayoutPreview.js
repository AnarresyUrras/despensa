import { addKitchenFurniture, addKitchenWall, createKitchenLayout } from './kitchenLayoutRules.js';

// A deliberately unmapped example. It is not a household layout and must never
// be saved automatically or inferred from existing category names.
export function createKitchenPreview() {
  let sequence = 0;
  const makeId = () => `preview-${++sequence}`;
  let layout = createKitchenLayout(makeId);
  layout = addKitchenWall(layout, { name: 'Küchenwand 1', width: 24, height: 14 }, makeId);
  layout = addKitchenWall(layout, { name: 'Küchenwand 2', width: 24, height: 14 }, makeId);
  const furniture = [
    [
      ['Oberschrank', 'upper-cabinet', '#E3D4B9', 1, 1, 7, 4],
      ['Dunstabzug', 'hood', '#D8E3E4', 9, 1, 5, 4],
      ['Oberschrank', 'upper-cabinet', '#DCEBDD', 15, 1, 4, 4],
      ['Kühlschrank', 'refrigerator', '#D8E3E4', 20, 1, 4, 12],
      ['Arbeitsplatte', 'countertop', '#AD9E82', 1, 8, 12, 1],
      ['Backofen', 'oven', '#455A50', 1, 9, 6, 4],
      ['Unterschrank', 'lower-cabinet', '#E3D4B9', 7, 9, 6, 4],
      ['Unterschrank 2', 'lower-cabinet', '#E3D4B9', 13, 9, 6, 4],
      ['Spüle', 'sink', '#D8E3E4', 13, 7, 6, 2]
    ],
    [
      ['Hochschrank', 'tall-cabinet', '#E3D4B9', 1, 1, 6, 12],
      ['Fenster', 'window', '#D8E3E4', 8, 1, 9, 5],
      ['Regal', 'shelf', '#DCEBDD', 18, 1, 5, 5],
      ['Arbeitsplatte', 'countertop', '#AD9E82', 8, 8, 15, 1],
      ['Schubladen', 'drawer', '#E3D4B9', 8, 9, 7, 4],
      ['Unterschrank', 'lower-cabinet', '#DCEBDD', 15, 9, 8, 4]
    ]
  ];
  for (const [index, items] of furniture.entries()) {
    for (const [name, type, color, x, y, width, height] of items) {
      layout = addKitchenFurniture(layout, layout.walls[index].id,
        { name, type, color, x, y, width, height }, [], makeId);
    }
  }
  return layout;
}
