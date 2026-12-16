import { expect, test } from 'vitest';
import { saveFreezerPreference } from '../../src/features/freezer/freezerLayoutRules.js';

test('initial freezing preference is exclusive and independent of consumption preference', () => {
  const large = { id: 'large', preferred: true, initialFreezing: true };
  const small = { id: 'small', preferred: false, initialFreezing: true };
  expect(saveFreezerPreference([large, small], small)).toEqual([
    { ...large, initialFreezing: false }, small
  ]);
  const next = { ...large, initialFreezing: false };
  expect(saveFreezerPreference([next, small], next)).toEqual([next, small]);
});
