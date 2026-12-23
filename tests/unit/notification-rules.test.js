import { describe, expect, test } from 'vitest';
import { deriveNotifications, notificationStatus, notificationPreferences } from '../../src/features/notifications/notificationRules.js';
import { consumptionCalendarDate } from '../../src/domain/inventory/consumptionRules.js';

const today = '2026-03-29';
const stock = (overrides = {}) => ({ id: 's1', name: 'Fictional beans', closed: 3, opened: 0, min: 2, expiry: '', stockUnit: 'cans', ...overrides });
const derive = extra => deriveNotifications({ today, ...extra });

describe('unified reminder projection', () => {
  test('handles exact date boundaries, invalid/missing dates, empty stock and type-specific caution', () => {
    const records = [
      stock({ id: 'today', expiry: today }),
      stock({ id: 'past', expiry: '2026-03-28' }),
      stock({ id: 'boundary', expiry: '2026-04-12', expiryType: 'useBy' }),
      stock({ id: 'future', expiry: '2026-04-13' }),
      stock({ id: 'unknown', expiry: '2026-02-29' }),
      stock({ id: 'empty', closed: 0, min: 0, expiry: today })
    ];
    expect(derive({ stock: records })).toMatchObject([
      { category: 'expiry', entityId: 'past', days: -1, dateType: 'bestBefore' },
      { category: 'expiry', entityId: 'today', days: 0, dateType: 'bestBefore' },
      { category: 'expiry', entityId: 'boundary', days: 14, dateType: 'useBy' }
    ]);
    expect(derive({ stock: records, preferences: { expiryDays: 0 } })).toHaveLength(2);
    expect(derive({ stock: [stock({ expiry: today, expiryType: 'unknown' })] })).toMatchObject([{ dateType: 'unknownDate' }]);
    expect(consumptionCalendarDate(new Date('2026-03-28T23:59:59Z'))).toBe(today);
  });

  test('stable IDs, deduplication, category suppression, resolution and expiry evidence changes', () => {
    const record = stock({ expiry: today });
    const first = derive({ stock: [record, record] });
    expect(first).toHaveLength(1);
    expect(derive({ stock: [structuredClone(record)] })).toEqual(first);
    expect(derive({ stock: [record], preferences: { expiry: false } })).toEqual([]);
    expect(derive({ stock: [stock({ expiry: today, closed: 0, min: 0 })] })).toEqual([]);
    expect(derive({ stock: [stock({ expiry: '2026-03-30' })] })[0].id).not.toBe(first[0].id);
  });

  test('freezer checks exact age and only positive batches, with low threshold strictly below', () => {
    const meals = [{ id: 'a', name: 'Old meal', date: '2026-03-22', portions: 1 },
      { id: 'b', name: 'Empty', date: '2025-01-01', portions: 0 },
      { id: 'c', name: 'Recent', date: '2026-03-23', portions: 3 }];
    const alerts = derive({ meals, stock: [stock({ closed: 1 })], preferences: { freezerDays: 7 } });
    expect(alerts).toMatchObject([{ category: 'freezer', entityId: 'a', days: 7 }, { category: 'low', total: 1, minimum: 2 }]);
    expect(derive({ stock: [stock({ closed: 2 })] })).toEqual([]);
  });

  test('restock integrates a confirmed forecast, avoids duplicate low alert, hides mismatched and stale forecasts', () => {
    const product = stock({ closed: 1 });
    const rule = { revision: 'r1', stockUnit: 'cans', quantity: 1, interval: 1, intervalUnit: 'day', minimumStock: 2,
      enabled: true, notificationsEnabled: true, startDate: today, processedOccurrences: 0 };
    const rules = new Map([[product.id, rule]]);
    expect(derive({ stock: [product], rules })).toMatchObject([{ category: 'restock', warning: 'threshold' }]);
    for (const patch of [{ stockUnit: 'pieces' }, { enabled: false }, { processedOccurrences: 1 }, { notificationsEnabled: false }]) {
      expect(derive({ stock: [product], rules: new Map([[product.id, { ...rule, ...patch }]]) })).toMatchObject([{ category: 'low' }]);
    }
  });

  test('known target prices use the latest compatible recorded observation, not historical minima', () => {
    const product = { id: 'p', name: 'Rice', normalizedProduct: { packUnit: 'g' }, unit: 'g', packSize: 500, targetPrice: 1.5,
      priceHistory: [
        { id: 'one', shop: 'A', unit: 'g', price: 1, size: 500, date: '2026-03-27' },
        { id: 'two', shop: 'A', unit: 'g', price: 2, size: 500, date: '2026-03-28' },
        { id: 'three', shop: 'B', unit: 'g', price: 1.5, size: 500, date: '2026-03-29' },
        { id: 'four', shop: 'C', unit: 'ml', price: 1, size: 500, date: '2026-03-29' },
        { id: 'five', shop: 'D', unit: 'g', price: 1, size: 500, date: '2026-01-20' }
      ] };
    expect(derive({ offers: [product] })).toMatchObject([{ category: 'offer', shop: 'B', price: 1.5 }]);
    expect(derive({ offers: [{ ...product, packSizeKnown: false }] })).toEqual([]);
  });

  test('personal snooze expiry and repeat stock reminders have deterministic behavior', () => {
    const [item] = derive({ stock: [stock({ closed: 1 })] });
    const now = Date.parse(today + 'T12:00Z');
    const states = new Map([[item.id, { status: 'snoozed', changedAt: new Date(now).toISOString(), until: new Date(now + 1000).toISOString() }]]);
    expect(notificationStatus(item, states, now)).toBe('snoozed');
    expect(notificationStatus(item, states, now + 1000)).toBe('unread');
    states.set(item.id, { status: 'dismissed', changedAt: new Date(now).toISOString() });
    expect(notificationStatus(item, states, now + 6 * 86400000)).toBe('dismissed');
    expect(notificationStatus(item, states, now + 7 * 86400000)).toBe('unread');
    expect(notificationPreferences({ expiryDays: -1, freezerDays: 900, low: false })).toMatchObject({ expiryDays: 14, freezerDays: 180, low: false });
  });
});
