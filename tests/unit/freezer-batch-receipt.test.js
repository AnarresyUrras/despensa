import { expect, test } from 'vitest';
import { verifyFreezerBatchReceipt } from '../../src/features/freezer/freezerBatchReceipt.js';

test('a v2 raw freezer create receipt cannot acknowledge inventory debits', () => {
  const id = '987b1f1f-6dd1-4cc4-8a04-8364b47613a8';
  const request = { p_payload: { meal: { id, freezerItemType: 'ingredient' } }, p_operation_id: id };
  const receipt = { mealId: id, replayed: false, used: [], missing: [], review: [] };
  const records = new Map([[id, 'meal'], ['workflow:' + id + ':1', 'log']]);
  expect(verifyFreezerBatchReceipt('create_normalized_freezer_batch', request, receipt, records)).toBe(records);
  expect(() => verifyFreezerBatchReceipt('create_normalized_freezer_batch', request, receipt,
    new Map([...records, ['foreign-stock', 'stock']]))).toThrow('Invalid freezer batch receipt');
});

test('a freezer clear receipt must keep the original meal and acknowledge exactly its quantity and movement', () => {
  const request = { p_payload: { id: 'fixture', expected: { portions: 3 } }, p_operation_id: 'removal' };
  const receipt = { mealId: 'fixture', replayed: false, quantity: 3 };
  const records = new Map([['fixture', 'meal'], ['op:removal', 'log']]);
  expect(verifyFreezerBatchReceipt('clear_normalized_freezer_batch', request, receipt, records)).toBe(records);
  expect(() => verifyFreezerBatchReceipt('clear_normalized_freezer_batch', request, { ...receipt, quantity: 2 }, records))
    .toThrow('Invalid freezer batch receipt');
});
