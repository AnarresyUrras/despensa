import { describe, expect, test } from 'vitest';
import {
  normalizePackageMetadata,
  remainingFromPercentage,
  percentageFromRemaining,
  getAvailableQuantity
} from '../../src/features/inventory/stockPackageRules.js';

describe('RECIPE-03: stock package metadata', () => {
  test('preserves compatibility with legacy stock', () => {
    expect(normalizePackageMetadata({})).toEqual({
      packSize: null,
      packUnit: null
    });
  });

  test.each([
    [500, 'g', 500, 'g'],
    [1, 'kg', 1000, 'g'],
    [400, 'ml', 400, 'ml'],
    [1.5, 'l', 1500, 'ml'],
    [6, 'Stk', 6, 'Stk'],
    [6, 'Stück', 6, 'Stk'],
    ['0,5', 'kg', 500, 'g']
  ])(
    'normalizes package size %s %s',
    (packSize, packUnit, expectedSize, expectedUnit) => {
      expect(
        normalizePackageMetadata({ packSize, packUnit })
      ).toEqual({
        packSize: expectedSize,
        packUnit: expectedUnit
      });
    }
  );

  test.each([
    [0, 'g'],
    [-500, 'g'],
    [null, 'g'],
    ['', 'g'],
    [500, ''],
    [500, 'unknown'],
    [500, 'EL'],
    [Infinity, 'g'],
    [true, 'g'],
    [1.5, 'Stk']
  ])(
    'rejects invalid package metadata %s %s',
    (packSize, packUnit) => {
      expect(
        normalizePackageMetadata({ packSize, packUnit })
      ).toEqual({
        packSize: null,
        packUnit: null
      });
    }
  );




});

describe('RECIPE-03: opened package percentages', () => {
  test.each([
    [500, 1, 33, 165],
    [1000, 1, 25, 250],
    [400, 2, 50, 400],
    [500, 1, 100, 500],
    [500, 1, 0, 0],
    [500, 0, 50, 0],
    [80, 1, 33, 26.4]
  ])(
    'calculates remaining quantity for %s x %s at %s percent',
    (packSize, opened, percent, expected) => {
      expect(
        remainingFromPercentage(packSize, opened, percent)
      ).toBeCloseTo(expected, 8);
    }
  );

  test.each([-1, 101, null, '', NaN, Infinity, true])(
    'rejects invalid or unknown percentage %s',
    percent => {
      expect(
        remainingFromPercentage(500, 1, percent)
      ).toBeNull();
    }
  );

  test('does not assume unknown package size', () => {
    expect(
      remainingFromPercentage(null, 1, 50)
    ).toBeNull();
  });

  test('does not accept fractional package counts', () => {
    expect(
      remainingFromPercentage(500, 1.5, 50)
    ).toBeNull();
  });

  test.each([
    [500, 1, 165, 33],
    [1000, 1, 250, 25],
    [400, 2, 400, 50],
    [500, 1, 500, 100],
    [500, 1, 0, 0]
  ])(
    'calculates percentage from remaining quantity',
    (packSize, opened, remaining, expected) => {
      expect(
        percentageFromRemaining(packSize, opened, remaining)
      ).toBeCloseTo(expected, 8);
    }
  );

  test('preserves an unknown remaining quantity', () => {
    expect(
      percentageFromRemaining(500, 1, null)
    ).toBeNull();
  });

  test('rejects remaining quantity above package capacity', () => {
    expect(
      percentageFromRemaining(500, 1, 600)
    ).toBeNull();
  });

  test('rejects negative remaining quantity', () => {
    expect(
      percentageFromRemaining(500, 1, -100)
    ).toBeNull();
  });
});

describe('RECIPE-03: available stock quantity', () => {
  test('calculates unopened package quantities', () => {
    expect(getAvailableQuantity({
      closed: 3,
      opened: 0,
      packSize: 500,
      packUnit: 'g'
    })).toEqual({
      status: 'known',
      quantity: 1500,
      unit: 'g',
      estimated: false
    });
  });

  test('includes estimated opened package quantities', () => {
    expect(getAvailableQuantity({
      closed: 3,
      opened: 1,
      packSize: 500,
      packUnit: 'g',
      openedRemaining: 165,
      remainingEstimated: true
    })).toEqual({
      status: 'known',
      quantity: 1665,
      unit: 'g',
      estimated: true
    });
  });

  test('reports unknown opened quantities separately', () => {
    expect(getAvailableQuantity({
      closed: 3,
      opened: 1,
      packSize: 500,
      packUnit: 'g',
      openedRemaining: null
    })).toEqual({
      status: 'partial',
      quantity: 1500,
      unit: 'g',
      estimated: false
    });
  });

  test('does not invent quantities for legacy stock', () => {
    expect(getAvailableQuantity({
      closed: 3,
      opened: 1
    })).toEqual({
      status: 'unknown',
      quantity: null,
      unit: null,
      estimated: false
    });
  });

  test('handles empty inventory', () => {
    expect(getAvailableQuantity({
      closed: 0,
      opened: 0,
      packSize: 500,
      packUnit: 'g'
    })).toEqual({
      status: 'known',
      quantity: 0,
      unit: 'g',
      estimated: false
    });
  });

  test('rejects invalid opened remaining quantities', () => {
    expect(getAvailableQuantity({
      closed: 1,
      opened: 1,
      packSize: 500,
      packUnit: 'g',
      openedRemaining: 600
    }).status).toBe('invalid');
  });

  test('does not mutate the stock record', () => {
    const stock = {
      closed: 2,
      opened: 1,
      packSize: 500,
      packUnit: 'g',
      openedRemaining: 165
    };

    const original = structuredClone(stock);

    getAvailableQuantity(stock);

    expect(stock).toEqual(original);
  });
});
