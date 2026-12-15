import { describe, expect, test } from 'vitest';
import {
  consumeStockPackage
} from '../../src/features/inventory/stockPackageRules.js';

const stock = {
  closed: 3,
  opened: 1,
  packSize: 500,
  packUnit: 'g',
  openedRemaining: 165,
  remainingEstimated: true
};

describe('RECIPE-03: package consumption', () => {
  test('consumes a closed package without changing opened stock', () => {
    expect(consumeStockPackage(stock, 'closed')).toEqual({
      ...stock,
      closed: 2
    });
  });

  test('clears remaining metadata after consuming the last opened package', () => {
    expect(consumeStockPackage(stock, 'opened')).toEqual({
      ...stock,
      opened: 0,
      openedRemaining: null,
      remainingEstimated: false
    });
  });

  test('does not invent remaining quantities for multiple opened packages', () => {
    const multiple = {
      ...stock,
      opened: 2,
      openedRemaining: 650
    };

    expect(consumeStockPackage(multiple, 'opened')).toEqual({
      ...multiple,
      opened: 1,
      openedRemaining: null,
      remainingEstimated: false
    });
  });

  test('preserves unknown remaining quantities', () => {
    const unknown = {
      ...stock,
      opened: 2,
      openedRemaining: null,
      remainingEstimated: false
    };

    expect(consumeStockPackage(unknown, 'opened')).toEqual({
      ...unknown,
      opened: 1
    });
  });

  test('does not consume unavailable closed packages', () => {
    const empty = { ...stock, closed: 0 };

    expect(consumeStockPackage(empty, 'closed')).toEqual(empty);
  });

  test('does not consume unavailable opened packages', () => {
    const empty = {
      ...stock,
      opened: 0,
      openedRemaining: null,
      remainingEstimated: false
    };

    expect(consumeStockPackage(empty, 'opened')).toEqual(empty);
  });

  test.each(['packSize', 'openedRemaining', '', null])(
    'rejects unsupported quantity field %s',
    field => {
      expect(consumeStockPackage(stock, field)).toEqual(stock);
    }
  );

  test('preserves compatibility with legacy stock', () => {
    const legacy = {
      id: 'legacy',
      closed: 2,
      opened: 1
    };

    expect(consumeStockPackage(legacy, 'opened')).toEqual({
      ...legacy,
      opened: 0
    });
  });

  test('does not mutate the original stock record', () => {
    const original = structuredClone(stock);

    consumeStockPackage(original, 'opened');

    expect(original).toEqual(stock);
  });

  test.each([-1, 1.5, NaN, Infinity, null, true])(
    'rejects invalid package counts %s',
    opened => {
      const invalid = { ...stock, opened };

      expect(consumeStockPackage(invalid, 'opened'))
        .toEqual(invalid);
    }
  );
});
