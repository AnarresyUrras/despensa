import {
  describe,
  expect,
  test
} from 'vitest';

import {
  projectPendingRows
} from '../../src/services/outbox/pendingProjection.js';

import {
  OPERATION_TYPES
} from '../../src/services/outbox/operationContract.js';

function rows() {
  return [
    {
      id: 'stock-a',
      kind: 'stock',
      data: {
        id: 'stock-a',
        closed: 5,
        opened: 1
      }
    },
    {
      id: 'meal-a',
      kind: 'meal',
      data: {
        id: 'meal-a',
        portions: 5,
        small: 2
      }
    }
  ];
}

function operation(type, request, sequence = 1) {
  return {
    operationId: 'fictional-' + sequence,
    sequence,
    type,
    status: 'pending',
    attempts: 0,
    revision: 0,
    payload: { request }
  };
}

function adjustment(delta, sequence = 1) {
  return operation(
    OPERATION_TYPES.INVENTORY_ADJUSTMENT,
    {
      p_item_id: 'stock-a',
      p_quantity: 'closed',
      p_delta: delta
    },
    sequence
  );
}

function mutation(changes, sequence = 1) {
  return operation(
    OPERATION_TYPES.HOUSEHOLD_MUTATION,
    {
      p_payload: { changes }
    },
    sequence
  );
}

function category(name) {
  return {
    id: 'category-a',
    name
  };
}

describe('DB-02: Pending operation projection', () => {
  test('does not modify confirmed rows', () => {
    const confirmed = rows();

    const result = projectPendingRows(
      confirmed,
      [adjustment(-1)]
    );

    expect(result.rows[0].data.closed).toBe(4);
    expect(confirmed[0].data.closed).toBe(5);
    expect(result.queueable).toBe(true);
  });

  test('combines multiple offline inventory adjustments', () => {
    const result = projectPendingRows(
      rows(),
      [adjustment(-1, 1), adjustment(-2, 2)]
    );

    expect(result.rows[0].data.closed).toBe(2);

    expect(result.projectedIds).toEqual([
      'fictional-1',
      'fictional-2'
    ]);

    expect(result.pendingCount).toBe(2);
  });

  test('preserves operation sequence', () => {
    const result = projectPendingRows(
      rows(),
      [adjustment(2, 2), adjustment(-6, 1)]
    );

    expect(result.rows[0].data.closed).toBe(5);
    expect(result.blockedBy).toBe('fictional-1');
    expect(result.queueable).toBe(false);
  });

  test('never projects negative stock', () => {
    const result = projectPendingRows(
      rows(),
      [adjustment(-6)]
    );

    expect(result.rows[0].data.closed).toBe(5);
    expect(result.queueable).toBe(false);
  });

  test.each([
    ['M', 4, 2],
    ['S', 4, 1]
  ])('projects %s portions separately', (
    quantity, portions, small
  ) => {
    const result = projectPendingRows(
      rows(),
      [
        operation(
          OPERATION_TYPES.INVENTORY_ADJUSTMENT,
          {
            p_item_id: 'meal-a',
            p_quantity: quantity,
            p_delta: -1
          }
        )
      ]
    );

    expect(result.rows[1].data.portions).toBe(portions);
    expect(result.rows[1].data.small).toBe(small);
  });

  test('does not fabricate confirmed movement history', () => {
    const result = projectPendingRows(
      rows(),
      [adjustment(-1)]
    );

    expect(
      result.rows.some(row => row.kind === 'log')
    ).toBe(false);
  });

  test('projects creation followed by a dependent edit', () => {
    const result = projectPendingRows(
      rows(),
      [
        mutation([{
          id: 'category-a',
          kind: 'cat',
          expected: null,
          next: category('Original')
        }], 1),
        mutation([{
          id: 'category-a',
          kind: 'cat',
          expected: category('Original'),
          next: category('Updated')
        }], 2)
      ]
    );

    expect(result.queueable).toBe(true);

    expect(result.rows.at(-1).data)
      .toEqual(category('Updated'));
  });

  test('projects deletion without changing confirmed data', () => {
    const confirmed = [
      ...rows(),
      {
        id: 'category-a',
        kind: 'cat',
        data: category('Original')
      }
    ];

    const result = projectPendingRows(
      confirmed,
      [
        mutation([{
          id: 'category-a',
          kind: 'cat',
          expected: category('Original'),
          next: null
        }])
      ]
    );

    expect(result.rows).toHaveLength(2);
    expect(confirmed).toHaveLength(3);
  });

  test('does not partially project a conflicting batch', () => {
    const result = projectPendingRows(
      rows(),
      [
        mutation([
          {
            id: 'category-a',
            kind: 'cat',
            expected: null,
            next: category('New')
          },
          {
            id: 'missing',
            kind: 'cat',
            expected: { id: 'missing' },
            next: null
          }
        ])
      ]
    );

    expect(result.rows).toEqual(rows());
    expect(result.queueable).toBe(false);
  });

  test.each([
    'processing',
    'retry_wait',
    'confirmed',
    'auth_required',
    'failed',
    'conflict'
  ])('does not project ambiguous or blocked %s operations', status => {
    const result = projectPendingRows(
      rows(),
      [
        { ...adjustment(-1, 1), status },
        adjustment(-1, 2)
      ]
    );

    expect(result.rows).toEqual(rows());
    expect(result.projectedIds).toEqual([]);
    expect(result.pendingCount).toBe(2);
    expect(result.blockedBy).toBe('fictional-1');
  });

  test('does not project an operation reset for manual retry', () => {
    const result = projectPendingRows(
      rows(),
      [
        {
          ...adjustment(-1),
          revision: 4
        }
      ]
    );

    expect(result.queueable).toBe(false);
    expect(result.rows).toEqual(rows());
  });

  test('does not repeat completed operations', () => {
    const result = projectPendingRows(
      rows(),
      [
        { ...adjustment(-1, 1), status: 'completed' },
        adjustment(-1, 2)
      ]
    );

    expect(result.rows[0].data.closed).toBe(4);
    expect(result.pendingCount).toBe(1);
  });

  test('does not guess complex workflow results', () => {
    const result = projectPendingRows(
      rows(),
      [
        operation(
          OPERATION_TYPES.INVENTORY_WORKFLOW,
          {},
          1
        ),
        adjustment(-1, 2)
      ]
    );

    expect(result.queueable).toBe(false);
    expect(result.rows).toEqual(rows());
  });

  test('produces the same view after reconstruction', () => {
    const operations = [
      adjustment(-1, 1),
      adjustment(-1, 2)
    ];

    const before = projectPendingRows(
      rows(),
      operations
    );

    const reopened = projectPendingRows(
      structuredClone(rows()),
      structuredClone(operations)
    );

    expect(reopened).toEqual(before);
  });
});
