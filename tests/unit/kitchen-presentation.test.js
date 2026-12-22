import { expect, test } from 'vitest';
import { kitchenFurnitureName, kitchenLabelColor } from '../../src/features/inventory/kitchenPresentation.js';

test('chooses readable foregrounds for arbitrary valid furniture colors', () => {
  expect(kitchenLabelColor('#000000')).toBe('#FFFFFF');
  expect(kitchenLabelColor('#FFFFFF')).toBe('#000000');
  expect(kitchenLabelColor('#244E3D')).toBe('#FFFFFF');
  expect(kitchenLabelColor('#E3EDDF')).toBe('#000000');
  expect(kitchenLabelColor('#767676')).toBe('#000000');
  expect(kitchenLabelColor('#757575')).toBe('#FFFFFF');
});

test('uses the current wall and raw furniture name without duplicating an existing prefix', () => {
  expect(kitchenFurnitureName('Wand A', 'Schrank')).toBe('Wand A – Schrank');
  expect(kitchenFurnitureName('Wand B', 'Schrank')).toBe('Wand B – Schrank');
  expect(kitchenFurnitureName('Neue Wand', 'Neuer Schrank')).toBe('Neue Wand – Neuer Schrank');
  expect(kitchenFurnitureName('Wand A', 'Wand A – Schrank')).toBe('Wand A – Schrank');
  expect(kitchenFurnitureName('Wand A', 'Wand A › Schrank')).toBe('Wand A – Schrank');
  expect(kitchenFurnitureName('Wand A', 'Wand A › Wand A – Schrank')).toBe('Wand A – Schrank');
});
