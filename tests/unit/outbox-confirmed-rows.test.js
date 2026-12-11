import {
  describe,
  expect,
  test
} from 'vitest';

import {
  replaceConfirmedRows,
  mergeConfirmedRows,
  updateConfirmedSnapshot,
  readConfirmedSnapshot
} from '../../src/services/outbox/confirmedRows.js';

import {
  captureMutationBase
} from '../../src/services/outbox/mutationPreparation.js';

import {
  fromRows
} from '../../src/domain/householdData.js';

const CACHE_A = 'fictional:user-a:household-a';
const CACHE_B = 'fictional:user-b:household-b';

function rows() {
  return [
    {
      id: 'category-a',
      kind: 'cat',
      seq: 1,
      data: {
        id: 'category-a',
        name: 'Fictional pantry'
      }
    },
    {
      id: 'catalog-a',
      kind: 'catalog',
      seq: 2,
      data: {
        id: 'catalog-a',
        name: 'Fictional beans',
        unit: 'latas',
        usualPrice: 2
      }
    }
  ];
}

function snapshot() {
  return updateConfirmedSnapshot(
    null,
    CACHE_A,
    { replaceRows: rows() }
  );
}

describe('DB-02: Raw confirmed household rows', () => {
  test('preserves original server JSON without normalization', () => {
    const original = rows();
    const raw = replaceConfirmedRows(original);

    expect(raw[1].data).toEqual(original[1].data);
    expect(raw[1].data.unit).toBe('latas');

    expect(raw[1].data)
      .not.toHaveProperty('priceHistory');

    expect(raw[1].data)
      .not.toHaveProperty('ean');
  });

  test('does not share mutable references with server responses', () => {
    const original = rows();
    const raw = replaceConfirmedRows(original);

    original[1].data.usualPrice = 99;

    expect(raw[1].data.usualPrice).toBe(2);
  });

  test('normalizing the UI does not mutate raw rows', () => {
    const raw = replaceConfirmedRows(rows());

    const view = fromRows(
      replaceConfirmedRows(raw)
    );

    expect(view.catalog[0].unit).toBe('Dosen');
    expect(raw[1].data.unit).toBe('latas');

    view.catalog[0].usualPrice = 50;

    expect(raw[1].data.usualPrice).toBe(2);
  });

  test('updates only records confirmed by the server', () => {
    const original = replaceConfirmedRows(rows());

    const updated = {
      ...original[1],
      data: {
        ...original[1].data,
        usualPrice: 3
      }
    };

    const next = mergeConfirmedRows(original, {
      upserts: [updated]
    });

    expect(next[0]).toEqual(original[0]);
    expect(next[1]).toEqual(updated);

    expect(original[1].data.usualPrice).toBe(2);
  });

  test('preserves the position of updated records', () => {
    const original = replaceConfirmedRows(rows());

    const next = mergeConfirmedRows(original, {
      upserts: [{
        ...original[0],
        data: {
          id: 'category-a',
          name: 'Fictional updated pantry'
        }
      }]
    });

    expect(next.map(row => row.id)).toEqual([
      'category-a',
      'catalog-a'
    ]);
  });

  test('appends newly confirmed records', () => {
    const next = mergeConfirmedRows(
      replaceConfirmedRows(rows()),
      {
        upserts: [{
          id: 'category-b',
          kind: 'cat',
          data: {
            id: 'category-b',
            name: 'Fictional additional pantry'
          }
        }]
      }
    );

    expect(next.map(row => row.id)).toEqual([
      'category-a',
      'catalog-a',
      'category-b'
    ]);
  });

  test('removes only explicitly deleted records', () => {
    const original = replaceConfirmedRows(rows());

    const next = mergeConfirmedRows(original, {
      deletedIds: ['catalog-a']
    });

    expect(next).toEqual([original[0]]);
    expect(original).toHaveLength(2);
  });

  test('handles repeated deletion notifications', () => {
    const original = replaceConfirmedRows(rows());

    const first = mergeConfirmedRows(original, {
      deletedIds: ['catalog-a']
    });

    const second = mergeConfirmedRows(first, {
      deletedIds: ['catalog-a']
    });

    expect(second).toEqual(first);
  });

  test('supports updates and deletions in the same reconciliation', () => {
    const original = replaceConfirmedRows(rows());

    const next = mergeConfirmedRows(original, {
      upserts: [{
        ...original[0],
        data: {
          id: 'category-a',
          name: 'Fictional renamed category'
        }
      }],
      deletedIds: ['catalog-a']
    });

    expect(next).toEqual([{
      id: 'category-a',
      kind: 'cat',
      data: {
        id: 'category-a',
        name: 'Fictional renamed category'
      }
    }]);
  });

  test('rejects duplicate record identities', () => {
    const input = rows();

    input.push(input[0]);

    expect(() => replaceConfirmedRows(input))
      .toThrow('Duplicate');
  });

  test('rejects inconsistent record identities', () => {
    const input = rows();

    input[0].data.id = 'different-category';

    expect(() => replaceConfirmedRows(input))
      .toThrow('identity mismatch');
  });

  test('rejects unknown record kinds', () => {
    const input = rows();

    input[0].kind = 'unsupported';

    expect(() => replaceConfirmedRows(input))
      .toThrow(TypeError);
  });

  test('rejects changes to the kind of existing records', () => {
    const original = replaceConfirmedRows(rows());

    expect(() => mergeConfirmedRows(original, {
      upserts: [{
        ...original[0],
        kind: 'shopping'
      }]
    })).toThrow('kind changed');
  });

  test('rejects contradictory reconciliation results', () => {
    const original = replaceConfirmedRows(rows());

    expect(() => mergeConfirmedRows(original, {
      upserts: [original[0]],
      deletedIds: [original[0].id]
    })).toThrow('updated and deleted together');
  });

  test('rejects non-JSON server values', () => {
    const input = rows();

    input[0].data.invalid = undefined;

    expect(() => replaceConfirmedRows(input))
      .toThrow(TypeError);
  });
});

describe('DB-02: Confirmed snapshot lifecycle', () => {
  test('establishes a snapshot from a complete authoritative load', () => {
    const saved = snapshot();

    expect(saved.cacheKey).toBe(CACHE_A);

    expect(readConfirmedSnapshot(saved, CACHE_A))
      .toEqual(replaceConfirmedRows(rows()));
  });

  test('does not expose the snapshot without a verified scope', () => {
    expect(readConfirmedSnapshot(snapshot(), null))
      .toBeNull();
  });

  test('does not expose another account or household snapshot', () => {
    expect(readConfirmedSnapshot(snapshot(), CACHE_B))
      .toBeNull();
  });

  test('cannot establish a complete snapshot from partial rows', () => {
    const result = updateConfirmedSnapshot(
      null,
      CACHE_A,
      { upserts: rows() }
    );

    expect(result).toBeNull();
  });

  test('invalidates raw state on a cache-only or legacy commit', () => {
    const result = updateConfirmedSnapshot(
      snapshot(),
      CACHE_A,
      undefined
    );

    expect(result).toBeNull();
  });

  test('cannot restore invalidated raw state from one Realtime event', () => {
    const invalidated = updateConfirmedSnapshot(
      snapshot(),
      CACHE_A,
      undefined
    );

    expect(updateConfirmedSnapshot(
      invalidated,
      CACHE_A,
      { upserts: [rows()[0]] }
    )).toBeNull();
  });

  test('does not merge partial changes into another scope', () => {
    expect(updateConfirmedSnapshot(
      snapshot(),
      CACHE_B,
      { upserts: rows() }
    )).toBeNull();
  });

  test('replaces the entire snapshot on a new authoritative load', () => {
    const replacement = [{
      id: 'other-category',
      kind: 'cat',
      data: {
        id: 'other-category',
        name: 'Fictional other household'
      }
    }];

    const saved = updateConfirmedSnapshot(
      snapshot(),
      CACHE_B,
      { replaceRows: replacement }
    );

    expect(readConfirmedSnapshot(saved, CACHE_A))
      .toBeNull();

    expect(readConfirmedSnapshot(saved, CACHE_B))
      .toEqual(replacement);
  });

  test('does not expose mutable internal snapshot references', () => {
    const saved = snapshot();

    const result = readConfirmedSnapshot(
      saved,
      CACHE_A
    );

    result[1].data.usualPrice = 99;

    expect(
      readConfirmedSnapshot(saved, CACHE_A)[1]
        .data.usualPrice
    ).toBe(2);
  });

  test('supplies raw preconditions to mutation preparation', () => {
    const saved = snapshot();

    const raw = readConfirmedSnapshot(saved, CACHE_A);

    const view = fromRows(
      replaceConfirmedRows(raw)
    );

    const base = captureMutationBase(raw, view);

    const next = structuredClone(view);

    next.catalog[0].usualPrice = 3;

    const [change] = base.prepareChanges(next);

    expect(change.expected).toEqual({
      id: 'catalog-a',
      name: 'Fictional beans',
      unit: 'latas',
      usualPrice: 2
    });

    expect(change.next).toEqual({
      ...change.expected,
      usualPrice: 3
    });
  });
});
