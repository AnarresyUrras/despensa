import { describe, expect, test, vi } from 'vitest';
import * as cache from '../../src/services/localCache.js';

const normalize = data => data;

describe('SEC-03: Cache key generation', () => {
  test('generates a dedicated key for a user and household', () => {
    expect(cache.getHouseholdCacheKey('user-a', 'home-a'))
      .toBe('vorratsmanager:v2:user:user-a:household:home-a');
  });

  test('generates different keys for different users', () => {
    expect(cache.getHouseholdCacheKey('user-a', 'home-a'))
      .not.toBe(cache.getHouseholdCacheKey('user-b', 'home-a'));
  });

  test('generates different keys for different households', () => {
    expect(cache.getHouseholdCacheKey('user-a', 'home-a'))
      .not.toBe(cache.getHouseholdCacheKey('user-a', 'home-b'));
  });

  test.each([
    [null, 'home-a'],
    ['user-a', null],
    ['', 'home-a'],
    ['user-a', '']
  ])('rejects incomplete cache identities', (userId, householdId) => {
    expect(cache.getHouseholdCacheKey(userId, householdId))
      .toBeNull();
  });
});

describe('SEC-03: Cache data isolation', () => {
  test('isolates cached data between users', () => {
    const keyA = cache.getHouseholdCacheKey('user-a', 'home-a');
    const keyB = cache.getHouseholdCacheKey('user-b', 'home-a');

    cache.writeCache(keyA, { stock: [{ id: 'item-a' }] });
    cache.writeCache(keyB, { stock: [{ id: 'item-b' }] });

    expect(cache.readCache(keyA, normalize))
      .toEqual({ stock: [{ id: 'item-a' }] });

    expect(cache.readCache(keyB, normalize))
      .toEqual({ stock: [{ id: 'item-b' }] });
  });

  test('isolates cached data between households', () => {
    const keyA = cache.getHouseholdCacheKey('user-a', 'home-a');
    const keyB = cache.getHouseholdCacheKey('user-a', 'home-b');

    cache.writeCache(keyA, { stock: [{ id: 'item-a' }] });

    expect(cache.readCache(keyB, normalize)).toBeNull();
  });

  test('isolates demo data from authenticated data', () => {
    const key = cache.getHouseholdCacheKey('user-a', 'home-a');

    cache.writeCache(cache.DEMO_CACHE_KEY, { stock: [] });
    cache.writeCache(key, { stock: [{ id: 'private-item' }] });

    expect(cache.readCache(cache.DEMO_CACHE_KEY, normalize))
      .toEqual({ stock: [] });
  });

  test('does not import legacy data into an authenticated cache', () => {
    const legacy = JSON.stringify({ stock: [{ id: 'legacy-item' }] });

    localStorage.setItem('vorratsmanager-v1', legacy);

    const key = cache.getHouseholdCacheKey('user-a', 'home-a');

    expect(cache.readCache(key, normalize)).toBeNull();

    expect(localStorage.getItem('vorratsmanager-v1'))
      .toBe(legacy);
  });
});

describe('SEC-03: Storage error handling', () => {
  test.each([
    '{invalid-json',
    'null',
    '[]',
    '123',
    '"invalid"'
  ])('rejects invalid cache content', raw => {
    localStorage.setItem(cache.DEMO_CACHE_KEY, raw);

    expect(cache.readCache(cache.DEMO_CACHE_KEY, normalize))
      .toBeNull();
  });

  test('rejects reads without a valid cache key', () => {
    localStorage.setItem('null', JSON.stringify({ stock: [] }));

    expect(cache.readCache(null, normalize)).toBeNull();
  });

  test('rejects writes without a valid cache key', () => {
    expect(cache.writeCache(null, { stock: [] })).toBe(false);
    expect(localStorage.getItem('null')).toBeNull();
  });

  test('handles storage read failures', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('Storage unavailable');
      });

    try {
      expect(cache.readCache(cache.DEMO_CACHE_KEY, normalize))
        .toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  test('handles storage write failures', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('Storage quota exceeded');
      });

    try {
      expect(cache.writeCache(cache.DEMO_CACHE_KEY, {}))
        .toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});