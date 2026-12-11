import {
  describe,
  expect,
  test
} from 'vitest';

import {
  IDBFactory
} from 'fake-indexeddb';

import {
  createOutboxScope
} from '../../src/services/outbox/operationContract.js';

import {
  saveOfflineSnapshot,
  readOfflineSnapshot,
  SNAPSHOT_SCHEMA_VERSION
} from '../../src/services/outbox/offlineSnapshot.js';

import {
  fromRows
} from '../../src/domain/householdData.js';

import {
  captureMutationBase
} from '../../src/services/outbox/mutationPreparation.js';

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000003';

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

const NOW = 1797000000000;

function rows(price = 2) {
  return [{
    id: 'catalog-a',
    kind: 'catalog',
    data: {
      id: 'catalog-a',
      name: 'Fictional beans',
      unit: 'latas',
      usualPrice: price
    }
  }];
}

function fixture() {
  const factory = new IDBFactory();

  return {
    save: (
      input = rows(),
      observedAt = NOW,
      owner = scope
    ) => saveOfflineSnapshot(
      owner,
      input,
      { factory, observedAt }
    ),

    read: (owner = scope) =>
      readOfflineSnapshot(owner, { factory })
  };
}

describe('DB-02: Persistent offline snapshots', () => {
  test('returns null when no snapshot exists', async () => {
    const f = fixture();

    expect(await f.read()).toBeNull();
  });

  test('persists raw rows across database connections', async () => {
    const f = fixture();

    expect(await f.save()).toBe(true);

    const snapshot = await f.read();

    expect(snapshot.schemaVersion)
      .toBe(SNAPSHOT_SCHEMA_VERSION);

    expect(snapshot.observedAt).toBe(NOW);
    expect(snapshot.rows).toEqual(rows());

    expect(snapshot.rows[0].data.unit).toBe('latas');
  });

  test('preserves the original values and absent defaults', async () => {
    const f = fixture();

    await f.save();

    const snapshot = await f.read();

    const view = fromRows(snapshot.rows);

    expect(view.catalog[0].unit).toBe('Dosen');

    expect(snapshot.rows[0].data.unit).toBe('latas');

    expect(snapshot.rows[0].data)
      .not.toHaveProperty('priceHistory');
  });

  test('does not store session credentials', async () => {
    const f = fixture();

    await f.save(rows(), NOW, {
      ...scope,
      accessToken: 'fictional-secret'
    });

    const snapshot = await f.read();

    expect(snapshot).not.toHaveProperty('accessToken');

    expect(JSON.stringify(snapshot))
      .not.toContain('fictional-secret');
  });

  test('does not expose another user snapshot', async () => {
    const f = fixture();

    await f.save();

    const otherScope = createOutboxScope(
      scope.projectScope,
      OTHER,
      HOUSEHOLD
    );

    expect(await f.read(otherScope)).toBeNull();
  });

  test('does not expose another household snapshot', async () => {
    const f = fixture();

    await f.save();

    const otherScope = createOutboxScope(
      scope.projectScope,
      USER,
      OTHER
    );

    expect(await f.read(otherScope)).toBeNull();
  });

  test('does not expose another Supabase project snapshot', async () => {
    const f = fixture();

    await f.save();

    const otherScope = createOutboxScope(
      'https://other.example',
      USER,
      HOUSEHOLD
    );

    expect(await f.read(otherScope)).toBeNull();
  });

  test('stores each household independently', async () => {
    const f = fixture();

    const otherScope = createOutboxScope(
      scope.projectScope,
      USER,
      OTHER
    );

    await f.save(rows(2));
    await f.save(rows(5), NOW, otherScope);

    expect((await f.read()).rows).toEqual(rows(2));

    expect((await f.read(otherScope)).rows)
      .toEqual(rows(5));
  });

  test('replaces an older complete snapshot', async () => {
    const f = fixture();

    await f.save(rows(2), NOW);
    await f.save(rows(3), NOW + 1000);

    expect((await f.read()).rows).toEqual(rows(3));
  });

  test('does not replace a newer snapshot with a delayed scan', async () => {
    const f = fixture();

    await f.save(rows(3), NOW + 1000);

    expect(await f.save(rows(2), NOW)).toBe(false);

    expect((await f.read()).rows).toEqual(rows(3));
  });

  test('keeps the most recent snapshot across concurrent writes', async () => {
    const f = fixture();

    await Promise.all([
      f.save(rows(3), NOW + 1000),
      f.save(rows(2), NOW),
      f.save(rows(4), NOW + 2000)
    ]);

    expect((await f.read()).rows).toEqual(rows(4));
  });

  test('does not retain mutable input references', async () => {
    const f = fixture();
    const input = rows();

    const pending = f.save(input);

    input[0].data.usualPrice = 99;

    await pending;

    expect((await f.read()).rows).toEqual(rows());
  });

  test('does not expose mutable stored references', async () => {
    const f = fixture();

    await f.save();

    const snapshot = await f.read();

    snapshot.rows[0].data.usualPrice = 99;

    expect((await f.read()).rows).toEqual(rows());
  });

  test('supports a deliberately empty authoritative snapshot', async () => {
    const f = fixture();

    await f.save([]);

    expect((await f.read()).rows).toEqual([]);
  });

  test('rejects invalid rows without replacing existing data', async () => {
    const f = fixture();

    await f.save();

    const invalid = rows(5);

    invalid[0].data.id = 'different-id';

    await expect(
      f.save(invalid, NOW + 1000)
    ).rejects.toThrow('identity mismatch');

    expect((await f.read()).rows).toEqual(rows());
  });

  test('rejects duplicate row identities', async () => {
    const f = fixture();

    await expect(
      f.save([...rows(), ...rows()])
    ).rejects.toThrow('Duplicate');
  });

  test('rejects invalid snapshot timestamps', async () => {
    const f = fixture();

    await expect(
      f.save(rows(), NaN)
    ).rejects.toThrow('timestamp');

    await expect(
      f.save(rows(), -1)
    ).rejects.toThrow('timestamp');
  });

  test('fails explicitly when IndexedDB is unavailable', async () => {
    await expect(
      saveOfflineSnapshot(scope, rows(), {
        factory: null
      })
    ).rejects.toThrow('IndexedDB is unavailable');
  });

  test('provides original preconditions after reopening', async () => {
    const f = fixture();

    await f.save();

    const snapshot = await f.read();

    const view = fromRows(
      structuredClone(snapshot.rows)
    );

    const base = captureMutationBase(
      snapshot.rows,
      view
    );

    view.catalog[0].usualPrice = 3;

    const [change] = base.prepareChanges(view);

    expect(change.expected).toEqual(rows(2)[0].data);
    expect(change.next).toEqual(rows(3)[0].data);
  });
});
