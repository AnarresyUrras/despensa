import {
  describe,
  expect,
  test
} from 'vitest';

import {
  fromRows
} from '../../src/domain/householdData.js';

import {
  captureMutationBase
} from '../../src/services/outbox/mutationPreparation.js';

import {
  createOutboxScope,
  OPERATION_TYPES
} from '../../src/services/outbox/operationContract.js';

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const OPERATION = '00000000-0000-4000-8000-000000000003';
const NOW = 1797000000000;

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

function fixtureRows() {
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
        usualPrice: 2,
        customLegacyField: {
          retained: true
        }
      }
    },
    {
      id: 'shopping-a',
      kind: 'shopping',
      seq: 3,
      data: {
        id: 'shopping-a',
        name: 'Fictional apples',
        done: false
      }
    },
    {
      id: 'stock-a',
      kind: 'stock',
      seq: 4,
      data: {
        id: 'stock-a',
        name: 'Fictional beans',
        closed: 3,
        opened: 0,
        unit: 'latas'
      }
    }
  ];
}

function fixture() {
  const rows = fixtureRows();
  const view = fromRows(
    structuredClone(rows)
  );

  const base = captureMutationBase(rows, view);

  return {
    rows,
    view,
    base,
    next: structuredClone(view)
  };
}

describe('DB-02: Confirmed mutation preparation', () => {
  test('does not turn normalization into a cloud mutation', () => {
    const f = fixture();

    expect(f.view.catalog[0].unit).toBe('Dosen');
    expect(f.view.catalog[0].priceHistory).toEqual([]);
    expect(f.view.shopping[0].qty).toBe(1);

    expect(f.base.prepareChanges(f.next)).toEqual([]);

    expect(f.base.prepareDraft(
      scope, f.next, OPERATION, NOW
    )).toBeNull();
  });

  test('uses the exact raw record as the expected state', () => {
    const f = fixture();

    f.next.catalog[0].usualPrice = 3;

    const changes = f.base.prepareChanges(f.next);

    expect(changes).toHaveLength(1);

    expect(changes[0]).toEqual({
      id: 'catalog-a',
      kind: 'catalog',
      expected: f.rows[1].data,
      next: {
        ...f.rows[1].data,
        usualPrice: 3
      }
    });
  });

  test('preserves unchanged legacy units and absent defaults', () => {
    const f = fixture();

    f.next.catalog[0].usualPrice = 4;

    const [change] = f.base.prepareChanges(f.next);

    expect(change.expected.unit).toBe('latas');
    expect(change.next.unit).toBe('latas');

    expect(change.next).not.toHaveProperty('priceHistory');
    expect(change.next).not.toHaveProperty('ean');
    expect(change.next).not.toHaveProperty('defaultLocation');

    expect(change.next.customLegacyField).toEqual({
      retained: true
    });
  });

  test('persists an explicitly changed normalized field', () => {
    const f = fixture();

    f.next.catalog[0].unit = 'Packungen';

    const [change] = f.base.prepareChanges(f.next);

    expect(change.expected.unit).toBe('latas');
    expect(change.next.unit).toBe('Packungen');
  });

  test('persists a new price observation without unrelated changes', () => {
    const f = fixture();

    f.next.catalog[0].priceHistory.push({
      date: '2026-12-11',
      shop: 'Fictional shop',
      price: 1.5,
      size: 1
    });

    const [change] = f.base.prepareChanges(f.next);

    expect(change.expected)
      .not.toHaveProperty('priceHistory');

    expect(change.next.priceHistory)
      .toEqual(f.next.catalog[0].priceHistory);

    expect(change.next.unit).toBe('latas');
  });

  test('preserves explicit null values', () => {
    const f = fixture();

    f.next.catalog[0].customLegacyField = null;

    const [change] = f.base.prepareChanges(f.next);

    expect(change.next.customLegacyField).toBeNull();
  });

  test('distinguishes removing a field from setting it to null', () => {
    const f = fixture();

    delete f.next.catalog[0].customLegacyField;

    const [change] = f.base.prepareChanges(f.next);

    expect(change.expected)
      .toHaveProperty('customLegacyField');

    expect(change.next)
      .not.toHaveProperty('customLegacyField');
  });

  test('creates records with an explicit missing precondition', () => {
    const f = fixture();

    const added = {
      id: 'category-new',
      name: 'Fictional shelf'
    };

    f.next.categories.push(added);

    expect(f.base.prepareChanges(f.next)).toEqual([
      {
        id: 'category-new',
        kind: 'cat',
        expected: null,
        next: added
      }
    ]);
  });

  test('deletes records using their original raw state', () => {
    const f = fixture();

    f.next.shopping = [];

    expect(f.base.prepareChanges(f.next)).toEqual([
      {
        id: 'shopping-a',
        kind: 'shopping',
        expected: f.rows[2].data,
        next: null
      }
    ]);
  });

  test('combines insertions, updates and deletions deterministically', () => {
    const f = fixture();

    f.next.categories.push({
      id: 'category-new',
      name: 'Fictional new category'
    });

    f.next.catalog[0].usualPrice = 3;
    f.next.shopping = [];

    const changes = f.base.prepareChanges(f.next);

    expect(changes.map(change => change.id)).toEqual([
      'catalog-a',
      'category-new',
      'shopping-a'
    ]);

    expect(changes[0].expected).not.toBeNull();
    expect(changes[1].expected).toBeNull();
    expect(changes[2].next).toBeNull();
  });

  test('does not generate mutations from object key ordering', () => {
    const f = fixture();

    f.next.catalog[0] = Object.fromEntries(
      Object.entries(f.next.catalog[0]).reverse()
    );

    expect(f.base.prepareChanges(f.next)).toEqual([]);
  });

  test('does not generate mutations from view list ordering', () => {
    const rows = fixtureRows();

    rows.push({
      id: 'category-b',
      kind: 'cat',
      seq: 5,
      data: {
        id: 'category-b',
        name: 'Fictional second category'
      }
    });

    const view = fromRows(rows);
    const base = captureMutationBase(rows, view);
    const next = structuredClone(view);

    next.categories.reverse();

    expect(base.prepareChanges(next)).toEqual([]);
  });

  test('rejects mismatched raw and normalized snapshots', () => {
    const f = fixture();

    f.rows[1].data.usualPrice = 100;

    expect(() => captureMutationBase(
      f.rows,
      f.view
    )).toThrow('do not match');
  });

  test('rejects an incomplete confirmed snapshot', () => {
    const f = fixture();

    expect(() => captureMutationBase(
      f.rows.slice(1),
      f.view
    )).toThrow('do not match');
  });

  test('rejects duplicate raw record identities', () => {
    const f = fixture();

    f.rows.push(structuredClone(f.rows[0]));

    expect(() => captureMutationBase(
      f.rows,
      f.view
    )).toThrow('Duplicate');
  });

  test('rejects duplicate identities across household lists', () => {
    const f = fixture();

    f.next.shopping.push({
      id: 'category-a',
      name: 'Fictional duplicate'
    });

    expect(() => f.base.prepareChanges(f.next))
      .toThrow('Duplicate');
  });

  test('rejects changing the kind of an existing record', () => {
    const f = fixture();

    f.next.categories = [];

    f.next.shopping.push({
      id: 'category-a',
      name: 'Fictional changed kind'
    });

    expect(() => f.base.prepareChanges(f.next))
      .toThrow('kind changed');
  });

  test('retains the original snapshot after remote changes', () => {
    const f = fixture();

    f.rows[1].data.usualPrice = 50;
    f.view.catalog[0].usualPrice = 50;

    f.next.catalog[0].usualPrice = 3;

    const [change] = f.base.prepareChanges(f.next);

    expect(change.expected.usualPrice).toBe(2);
    expect(change.next.usualPrice).toBe(3);
  });

  test('does not share mutable references with returned changes', () => {
    const f = fixture();

    f.next.catalog[0].usualPrice = 3;

    const first = f.base.prepareChanges(f.next);

    first[0].expected.usualPrice = 99;
    first[0].next.customLegacyField.retained = false;

    const second = f.base.prepareChanges(f.next);

    expect(second[0].expected.usualPrice).toBe(2);

    expect(
      second[0].next.customLegacyField.retained
    ).toBe(true);
  });

  test('creates a durable draft with the original operation ID', () => {
    const f = fixture();

    f.next.catalog[0].usualPrice = 3;

    const draft = f.base.prepareDraft(
      scope,
      f.next,
      OPERATION,
      NOW
    );

    expect(draft.type)
      .toBe(OPERATION_TYPES.HOUSEHOLD_MUTATION);

    expect(draft.operationId).toBe(OPERATION);

    expect(draft.payload.request).toEqual({
      p_household_id: HOUSEHOLD,
      p_operation_id: OPERATION,
      p_payload: {
        changes: f.base.prepareChanges(f.next)
      }
    });
  });

  test('does not allow generic stock quantity changes', () => {
    const f = fixture();

    f.next.stock[0].closed += 5;

    expect(() => f.base.prepareDraft(
      scope,
      f.next,
      OPERATION,
      NOW
    )).toThrow('Unsupported mutation kind');
  });

  test('rejects non-serializable mutation values', () => {
    const f = fixture();

    f.next.catalog[0].usualPrice = NaN;

    expect(() => f.base.prepareChanges(f.next))
      .toThrow(TypeError);
  });
});
