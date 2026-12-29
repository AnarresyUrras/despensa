// These keys label controls only; preset names and values are stored separately.
const furnitureKeys = Object.freeze({
  'upper-cabinet': 'inventory.kitchen.furniture.upperCabinet',
  'lower-cabinet': 'inventory.kitchen.furniture.lowerCabinet',
  'tall-cabinet': 'inventory.kitchen.furniture.tallCabinet',
  'refrigerator': 'inventory.kitchen.furniture.refrigerator',
  'drawer': 'inventory.kitchen.furniture.drawer',
  'shelf': 'inventory.kitchen.furniture.shelf',
  'oven': 'inventory.kitchen.furniture.oven',
  'sink': 'inventory.kitchen.furniture.sink',
  'hood': 'inventory.kitchen.furniture.hood',
  'window': 'inventory.kitchen.furniture.window',
  'fruit-bowl': 'inventory.kitchen.furniture.fruitBowl',
  'storage-object': 'inventory.kitchen.furniture.storageObject',
  'countertop': 'inventory.kitchen.furniture.countertop',
});
const colorKeys = Object.freeze({
  '#DCEBDD': 'inventory.kitchen.color.sage',
  '#F1E9D7': 'inventory.kitchen.color.sand',
  '#E0EBF0': 'inventory.kitchen.color.iceBlue',
  '#EAE3F0': 'inventory.kitchen.color.lavender',
  '#F0E3DB': 'inventory.kitchen.color.terracotta',
  '#F8F9F5': 'inventory.kitchen.color.cream',
  '#FFFFFF': 'inventory.kitchen.color.white',
  '#244E3D': 'inventory.kitchen.color.forest',
});

export function furnitureLabel(t, type) {
  return Object.hasOwn(furnitureKeys, type) ? t(furnitureKeys[type]) : type;
}

export function colorLabel(t, color) {
  const key = color.toUpperCase();
  return Object.hasOwn(colorKeys, key) ? t(colorKeys[key]) : t('inventory.kitchen.previousColor');
}
