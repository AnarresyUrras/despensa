import { findKitchenFurnitureSpace } from './kitchenLayoutRules.js';

// Persist the existing hexadecimal color format; these values match the app tokens.
export const KITCHEN_PALETTE = Object.freeze([
  { name: 'Salbei', color: '#DCEBDD' }, { name: 'Sand', color: '#F1E9D7' },
  { name: 'Eisblau', color: '#E0EBF0' }, { name: 'Lavendel', color: '#EAE3F0' },
  { name: 'Terrakotta', color: '#F0E3DB' }, { name: 'Creme', color: '#F8F9F5' },
  { name: 'Weiß', color: '#FFFFFF' }, { name: 'Waldgrün', color: '#244E3D' }
]);

export const KITCHEN_PRESETS = Object.freeze([
  { type: 'upper-cabinet', name: 'Oberschrank', width: 4, height: 3, color: '#F1E9D7' },
  { type: 'lower-cabinet', name: 'Unterschrank', width: 4, height: 4, color: '#F1E9D7' },
  { type: 'tall-cabinet', name: 'Hochschrank', width: 3, height: 10, color: '#DCEBDD' },
  { type: 'refrigerator', name: 'Kühlschrank', width: 4, height: 10, color: '#E0EBF0' },
  { type: 'drawer', name: 'Schubladen', width: 4, height: 4, color: '#DCEBDD' },
  { type: 'shelf', name: 'Regal', width: 4, height: 5, color: '#F1E9D7' },
  { type: 'oven', name: 'Backofen', width: 4, height: 4, color: '#244E3D' },
  { type: 'sink', name: 'Spüle', width: 5, height: 3, color: '#E0EBF0' },
  { type: 'hood', name: 'Dunstabzug', width: 4, height: 3, color: '#E0EBF0' },
  { type: 'window', name: 'Fenster', width: 6, height: 4, color: '#E0EBF0' },
  { type: 'countertop', name: 'Arbeitsplatte', width: 8, height: 1, color: '#F1E9D7' },
  { type: 'fruit-bowl', name: 'Obstschale', width: 3, height: 2, color: '#F0E3DB' },
  { type: 'storage-object', name: 'Aufbewahrungsobjekt', width: 3, height: 2, color: '#DCEBDD' }
]);

export const kitchenFurnitureNames = Object.fromEntries(KITCHEN_PRESETS.map(({ type, name }) => [type, name]));

export function kitchenPresetPlacement(wall, type, localizedName) {
  const preset = KITCHEN_PRESETS.find(item => item.type === type);
  if (!preset) throw new TypeError('Unknown furniture preset');
  const geometry = findKitchenFurnitureSpace(wall, preset.width, preset.height);
  if (!geometry) return null;
  const names = new Set(wall.furniture.map(item => item.name));
  const base = localizedName ?? preset.name;
  let name = base;
  for (let suffix = 2; names.has(name); suffix++) name = `${base} ${suffix}`;
  return { ...preset, ...geometry, name, locationId: null };
}
