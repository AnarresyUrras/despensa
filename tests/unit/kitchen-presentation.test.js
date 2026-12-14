import { expect, test } from 'vitest';
import { kitchenLabelColor } from '../../src/features/inventory/kitchenPresentation.js';

test('chooses readable foregrounds for arbitrary valid furniture colors', () => {
  expect(kitchenLabelColor('#000000')).toBe('#FFFFFF');
  expect(kitchenLabelColor('#FFFFFF')).toBe('#000000');
  expect(kitchenLabelColor('#244E3D')).toBe('#FFFFFF');
  expect(kitchenLabelColor('#E3EDDF')).toBe('#000000');
  expect(kitchenLabelColor('#767676')).toBe('#000000');
  expect(kitchenLabelColor('#757575')).toBe('#FFFFFF');
});
