import { describe, expect, test } from 'vitest';
import {
  stockPackageFormValues,
  stockPackageFromForm
} from '../../src/features/inventory/stockPackageForm.js';

describe('RECIPE-03: stock package form', () => {
  test('supports legacy products without package metadata', () => {
    expect(stockPackageFormValues({
      closed: 3,
      opened: 1
    })).toEqual({
      packSize: '',
      packUnit: '',
      remainingPercent: ''
    });
  });

  test('loads existing package metadata into the form', () => {
    expect(stockPackageFormValues({
      packSize: 500,
      packUnit: 'g',
      opened: 1,
      openedRemaining: 165
    })).toEqual({
      packSize: '500',
      packUnit: 'g',
      remainingPercent: '33'
    });
  });

  test('does not assume opened packages are full', () => {
    expect(stockPackageFormValues({
      packSize: 500,
      packUnit: 'g',
      opened: 1,
      openedRemaining: null
    }).remainingPercent).toBe('');
  });

  test('converts an estimated percentage into remaining quantity', () => {
    expect(stockPackageFromForm({
      packSize: '500',
      packUnit: 'g',
      opened: '1',
      remainingPercent: '33'
    })).toEqual({
      packSize: 500,
      packUnit: 'g',
      openedRemaining: 165,
      remainingEstimated: true
    });
  });

  test('supports multiple opened packages', () => {
    expect(stockPackageFromForm({
      packSize: '400',
      packUnit: 'ml',
      opened: '2',
      remainingPercent: '50'
    }).openedRemaining).toBe(400);
  });

  test('preserves unknown remaining quantities', () => {
    expect(stockPackageFromForm({
      packSize: '500',
      packUnit: 'g',
      opened: '1',
      remainingPercent: ''
    })).toEqual({
      packSize: 500,
      packUnit: 'g',
      openedRemaining: null,
      remainingEstimated: false
    });
  });

  test('clears remaining quantity when no opened packages remain', () => {
    expect(stockPackageFromForm({
      packSize: '500',
      packUnit: 'g',
      opened: '0',
      remainingPercent: '33'
    }).openedRemaining).toBeNull();
  });

  test('supports explicitly empty opened packages', () => {
    expect(stockPackageFromForm({
      packSize: '500',
      packUnit: 'g',
      opened: '1',
      remainingPercent: '0'
    }).openedRemaining).toBe(0);
  });

  test('supports missing package metadata', () => {
    expect(stockPackageFromForm({
      packSize: '',
      packUnit: '',
      opened: '1',
      remainingPercent: ''
    })).toEqual({
      packSize: null,
      packUnit: null,
      openedRemaining: null,
      remainingEstimated: false
    });
  });

  test.each([
    { packSize: '0', packUnit: 'g' },
    { packSize: '-500', packUnit: 'g' },
    { packSize: '500', packUnit: '' },
    { packSize: '', packUnit: 'g' },
    { packSize: '500', packUnit: 'unknown' }
  ])('rejects invalid package metadata: %j', values => {
    expect(() => stockPackageFromForm({
      ...values,
      opened: '0',
      remainingPercent: ''
    })).toThrow();
  });

  test.each(['-1', '101', 'unknown'])(
    'rejects invalid remaining percentage %s',
    remainingPercent => {
      expect(() => stockPackageFromForm({
        packSize: '500',
        packUnit: 'g',
        opened: '1',
        remainingPercent
      })).toThrow();
    }
  );

  test('rejects percentages without package size', () => {
    expect(() => stockPackageFromForm({
      packSize: '',
      packUnit: '',
      opened: '1',
      remainingPercent: '50'
    })).toThrow();
  });

  test('preserves exact quantities during unrelated edits', () => {
    const original = {
      packSize: 500,
      packUnit: 'g',
      opened: 1,
      openedRemaining: 173.456,
      remainingEstimated: false
    };

    const form = {
      ...stockPackageFormValues(original),
      opened: '1'
    };

    expect(stockPackageFromForm(form, original)).toEqual({
      packSize: 500,
      packUnit: 'g',
      openedRemaining: 173.456,
      remainingEstimated: false
    });
  });

  test('rejects fractional piece quantities', () => {
    expect(() => stockPackageFromForm({
      packSize: '6',
      packUnit: 'Stk',
      opened: '1',
      remainingPercent: '25'
    })).toThrow();
  });

  test('clears stale remaining percentage when the number of opened packages changes', () => {
    const original = { packSize: 500, packUnit: 'g', opened: 1, openedRemaining: 250 };
    const form = { ...stockPackageFormValues(original), opened: '2' };
    expect(stockPackageFromForm(form, original).openedRemaining).toBeNull();
  });

  test('accepts a changed remaining percentage after the number of packages changes', () => {
    const original = { packSize: 500, packUnit: 'g', opened: 1, openedRemaining: 250 };
    const form = { ...stockPackageFormValues(original), opened: '2', remainingPercent: '30' };
    expect(stockPackageFromForm(form, original).openedRemaining).toBe(300);
  });
});
