import { expect, test } from 'vitest';
import { layoutMutationReceiptRecords } from '../../src/features/freezer/layoutMutationReceipt.js';

const base = { replayed: false, used: [], missing: [] };
const layouts = [
  { id: 'a', preferred: true }, { id: 'b' }, { id: 'c', initialFreezing: true }
];

test('the freezer receipt is restricted to the edited layout and the displaced preferences', () => {
  const request = { id: 'b', expectedLayouts: layouts, next: { id: 'b', preferred: true, initialFreezing: false } };
  const receipt = { ...base, layoutId: 'b', deleted: false };
  expect([...layoutMutationReceiptRecords('mutate_normalized_freezer_layout', request, receipt)])
    .toEqual([['b', 'freezer_layout'], ['a', 'freezer_layout']]);
  expect(() => layoutMutationReceiptRecords('mutate_normalized_freezer_layout', request, { ...receipt, layoutId: 'c' }))
    .toThrow('Invalid freezer layout');
  expect([...layoutMutationReceiptRecords('mutate_normalized_freezer_layout', { ...request, next: null }, { ...receipt, deleted: true })])
    .toEqual([['b', 'freezer_layout']]);
});

test('the kitchen receipt is restricted to the singleton layout record and no inventory side effects', () => {
  expect([...layoutMutationReceiptRecords('save_normalized_kitchen_layout', {}, base)])
    .toEqual([['kitchen-layout:household', 'kitchen_layout']]);
  expect(() => layoutMutationReceiptRecords('save_normalized_kitchen_layout', {}, { ...base, used: ['stock'] }))
    .toThrow('Invalid layout mutation receipt');
});
