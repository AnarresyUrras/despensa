import {
  describe,
  expect,
  test,
  vi
} from 'vitest';

import {
  createInventoryOutboxDraft,
  createHouseholdMutationOutboxDraft,
  createOutboxScope,
  outboxScopeKey,
  OPERATION_TYPES
} from '../../src/services/outbox/operationContract.js';

import {
  openOutboxRepository
} from '../../src/services/outbox/outboxRepository.js';

import {
  submitOutboxOperation,
  reconcileOutboxOperation
} from '../../src/services/outbox/operationExecutor.js';

import {
  IDBFactory
} from 'fake-indexeddb';

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const OPERATION = '00000000-0000-4000-8000-000000000003';
const NOW = 1797000000000;

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

function changes() {
  return [{
    id: 'category-a',
    kind: 'cat',
    expected: {
      id: 'category-a',
      name: 'Fictional original'
    },
    next: {
      id: 'category-a',
      name: 'Fictional updated'
    }
  }];
}

function mutationDraft(input = changes()) {
  return createHouseholdMutationOutboxDraft(
    scope,
    input,
    OPERATION,
    NOW
  );
}

function adjustmentDraft() {
  return createInventoryOutboxDraft(
    scope,
    {
      confirmed: false,
      request: {
        p_household_id: HOUSEHOLD,
        p_operation_id: OPERATION,
        p_item_id: 'stock-a',
        p_quantity: 'closed',
        p_delta: 2
      }
    },
    NOW
  );
}

function purchaseDraft() {
  return createInventoryOutboxDraft(
    scope,
    {
      confirmed: false,
      workflow: 'confirm_shopping_purchase',
      request: {
        p_household_id: HOUSEHOLD,
        p_operation_id: OPERATION,
        p_payload: {
          stockId: 'stock-a',
          quantity: 2,
          expected: {
            closed: 1,
            opened: 0,
            min: 3,
            unit: 'Dosen'
          }
        }
      }
    },
    NOW
  );
}

function processing(draft = mutationDraft()) {
  return {
    ...draft,
    scopeKey: outboxScopeKey(scope),
    sequence: 1,
    revision: 1,
    status: 'processing',
    attempts: 1,
    reconciliationAttempts: 0,
    updatedAt: NOW,
    receipt: null,
    failure: null,
    nextAttemptAt: null
  };
}

function mutationReceipt() {
  return {
    action: 'apply_household_mutation',
    replayed: false,
    records: [
      { id: 'category-a', kind: 'cat' }
    ]
  };
}

function setup() {
  const rpc = vi.fn();
  const select = vi.fn();
  const eq = vi.fn();
  const inQuery = vi.fn();

  select.mockReturnValue({ eq });
  eq.mockReturnValue({ in: inQuery });

  const context = {
    scope,
    isCurrent: vi.fn(() => true),
    client: {
      rpc,
      from: vi.fn(() => ({ select }))
    }
  };

  return {
    context,
    rpc,
    select,
    eq,
    inQuery
  };
}

describe('DB-02: Household mutation contract', () => {
  test('preserves expected and next states', () => {
    const input = changes();
    const draft = mutationDraft(input);

    expect(draft.type)
      .toBe(OPERATION_TYPES.HOUSEHOLD_MUTATION);

    expect(draft.operationId).toBe(OPERATION);

    expect(draft.payload.request.p_payload.changes)
      .toEqual(input);

    input[0].next.name = 'Fictional later mutation';

    expect(draft.payload.request.p_payload.changes[0].next.name)
      .toBe('Fictional updated');
  });

  test('rejects duplicate record IDs', () => {
    const input = changes();

    expect(() => mutationDraft([
      input[0], input[0]
    ])).toThrow('Duplicate');
  });

  test('rejects unsupported stock writes', () => {
    expect(() => mutationDraft([{
      id: 'stock-a',
      kind: 'stock',
      expected: null,
      next: { id: 'stock-a', closed: 10 }
    }])).toThrow('Unsupported mutation kind');
  });

  test('rejects mismatched record identities', () => {
    const input = changes();

    input[0].next.id = 'other-record';

    expect(() => mutationDraft(input))
      .toThrow('identity mismatch');
  });

  test('rejects empty mutations', () => {
    expect(() => mutationDraft([])).toThrow();
  });

  test('rejects an oversized mutation batch', () => {
    const input = Array.from(
      { length: 501 },
      (_, index) => ({
        id: 'cat-' + index,
        kind: 'cat',
        expected: null,
        next: { id: 'cat-' + index }
      })
    );

    expect(() => mutationDraft(input)).toThrow();
  });

  test('supports explicit missing record states', () => {
    const input = changes();

    input[0].next = null;

    expect(
      mutationDraft(input).payload.request
        .p_payload.changes[0].next
    ).toBeNull();
  });

  test('persists generic mutations through the repository', async () => {
    const repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    try {
      const record = await repository.enqueue(
        mutationDraft()
      );

      expect(record.status).toBe('pending');

      expect(await repository.get(scope, OPERATION))
        .toEqual(record);
    } finally {
      repository.close();
    }
  });
});

describe('DB-02: Outbox execution adapter', () => {
  test('submits the exact generic mutation request', async () => {
    const fixture = setup();
    const record = processing();

    fixture.rpc.mockResolvedValue({
      data: mutationReceipt(),
      error: null
    });

    expect(await submitOutboxOperation(
      fixture.context, record
    )).toEqual(mutationReceipt());

    expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith(
      'apply_household_mutation',
      record.payload.request
    );
  });

  test('uses the existing atomic adjustment RPC', async () => {
    const fixture = setup();
    const record = processing(adjustmentDraft());

    fixture.rpc.mockResolvedValue({
      data: {
        kind: 'stock',
        item: { id: 'stock-a' },
        movement: { id: 'op:' + OPERATION },
        replayed: false
      },
      error: null
    });

    const receipt = await submitOutboxOperation(
      fixture.context, record
    );

    expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith(
      'adjust_inventory_quantity',
      record.payload.request
    );

    expect(receipt.records).toEqual([
      { id: 'stock-a', kind: 'stock' },
      { id: 'op:' + OPERATION, kind: 'log' }
    ]);
  });

  test('preserves the BUG-01 purchase UUID and receipt', async () => {
    const fixture = setup();
    const record = processing(purchaseDraft());

    const receipt = {
      action: 'confirm_shopping_purchase',
      replayed: true,
      records: [
        { id: 'stock-a', kind: 'stock' },
        { id: 'bought:' + OPERATION, kind: 'shopping' },
        { id: 'workflow:' + OPERATION + ':1', kind: 'log' }
      ],
      used: [],
      missing: []
    };

    fixture.rpc.mockResolvedValue({
      data: receipt,
      error: null
    });

    expect(await submitOutboxOperation(
      fixture.context, record
    )).toEqual(receipt);

    expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith(
      'confirm_shopping_purchase',
      record.payload.request
    );
  });

  test('rejects malformed or incomplete mutation receipts', async () => {
    const fixture = setup();

    fixture.rpc.mockResolvedValue({
      data: {
        ...mutationReceipt(),
        records: [
          { id: 'other-record', kind: 'cat' }
        ]
      },
      error: null
    });

    await expect(submitOutboxOperation(
      fixture.context, processing()
    )).rejects.toThrow('Receipt records');
  });

  test('preserves explicit server conflict classification', async () => {
    const fixture = setup();

    fixture.rpc.mockResolvedValue({
      data: null,
      status: 409,
      error: {
        code: 'PT409',
        message: 'Private fictional record'
      }
    });

    await expect(submitOutboxOperation(
      fixture.context, processing()
    )).rejects.toMatchObject({
      code: 'PT409',
      status: 409
    });
  });

  test('does not send an operation belonging to another scope', async () => {
    const fixture = setup();

    fixture.context.scope = createOutboxScope(
      scope.projectScope,
      '00000000-0000-4000-8000-000000000099',
      HOUSEHOLD
    );

    await expect(submitOutboxOperation(
      fixture.context, processing()
    )).rejects.toThrow('scope mismatch');

    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  test('does not dispatch an unpersisted pending operation', async () => {
    const fixture = setup();

    await expect(submitOutboxOperation(
      fixture.context,
      { ...processing(), status: 'pending' }
    )).rejects.toThrow('status');

    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  test('does not dispatch a confirmed operation again', async () => {
    const fixture = setup();

    await expect(submitOutboxOperation(
      fixture.context,
      {
        ...processing(),
        status: 'confirmed',
        receipt: mutationReceipt()
      }
    )).rejects.toThrow('status');

    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  test('returns a valid late receipt for its original scope', async () => {
    const fixture = setup();

    fixture.rpc.mockImplementation(async () => {
      fixture.context.isCurrent.mockReturnValue(false);

      return {
        data: mutationReceipt(),
        error: null
      };
    });

    expect(await submitOutboxOperation(
      fixture.context, processing()
    )).toEqual(mutationReceipt());
  });
});

describe('DB-02: Outbox reconciliation', () => {
  function confirmed() {
    return {
      ...processing(),
      status: 'confirmed',
      receipt: mutationReceipt()
    };
  }

  test('reads current records instead of historical payloads', async () => {
    const fixture = setup();

    const current = {
      id: 'category-a',
      kind: 'cat',
      data: {
        id: 'category-a',
        name: 'Fictional newer state'
      }
    };

    fixture.inQuery.mockResolvedValue({
      data: [current],
      count: 1,
      error: null
    });

    const snapshot = await reconcileOutboxOperation(
      fixture.context, confirmed()
    );

    expect(snapshot).toEqual({
      rows: [current],
      missing: []
    });

    expect(fixture.eq).toHaveBeenCalledWith(
      'household_id',
      HOUSEHOLD
    );

    expect(fixture.inQuery).toHaveBeenCalledWith(
      'id',
      ['category-a']
    );

    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  test('reports an authoritative missing record', async () => {
    const fixture = setup();

    fixture.inQuery.mockResolvedValue({
      data: [],
      count: 0,
      error: null
    });

    const snapshot = await reconcileOutboxOperation(
      fixture.context, confirmed()
    );

    expect(snapshot).toEqual({
      rows: [],
      missing: [['category-a', 'cat']]
    });
  });

  test('propagates read failures without sending another RPC', async () => {
    const fixture = setup();

    fixture.inQuery.mockResolvedValue({
      data: null,
      error: { code: '08006' }
    });

    await expect(reconcileOutboxOperation(
      fixture.context, confirmed()
    )).rejects.toMatchObject({
      code: '08006'
    });

    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  test('rejects stale reconciliation after a session change', async () => {
    const fixture = setup();

    fixture.inQuery.mockImplementation(async () => {
      fixture.context.isCurrent.mockReturnValue(false);

      return {
        data: [],
        count: 0,
        error: null
      };
    });

    await expect(reconcileOutboxOperation(
      fixture.context, confirmed()
    )).rejects.toThrow('no longer active');
  });

  test('rejects a malformed persisted receipt before reading', async () => {
    const fixture = setup();

    const record = confirmed();
    record.receipt.records = [
      { id: 'unrelated-record', kind: 'cat' }
    ];

    await expect(reconcileOutboxOperation(
      fixture.context, record
    )).rejects.toThrow();

    expect(fixture.context.client.from)
      .not.toHaveBeenCalled();
  });
});

describe('normalized purchase outbox', () => {
  function normalizedDraft() {
    return createInventoryOutboxDraft(scope, {
      confirmed: false,
      workflow: 'register_normalized_purchase',
      request: {
        p_household_id: HOUSEHOLD,
        p_operation_id: OPERATION,
        p_purchase: {
          id: 'purchase-a',
          retailerId: 'retailer-a',
          lines: [{ productId: 'product-a' }, { productId: null }]
        }
      }
    }, NOW);
  }

  function receipt() {
    return {
      purchase: { id: 'purchase-a' },
      stockIds: ['stock-a', null],
      records: [
        { id: 'purchase-a', kind: 'purchase' },
        { id: 'retailer-a', kind: 'retailer' },
        { id: 'product-a', kind: 'product' },
        { id: 'stock-a', kind: 'stock' },
        { id: 'receipt:' + OPERATION + ':1', kind: 'log' }
      ]
    };
  }

  test('submits the immutable normalized purchase request and accepts its records', async () => {
    const record = processing(normalizedDraft());
    const { context } = setup();
    context.client.rpc.mockResolvedValue({ data: receipt(), error: null });
    expect(await submitOutboxOperation(context, record)).toEqual(receipt());
    expect(context.client.rpc).toHaveBeenCalledWith('register_normalized_purchase', record.payload.request);
  });

  test('submits a pinned purchase through the guarded facade and keeps original receipt validation', async () => {
    const membership = createOutboxScope(scope.projectScope, USER, HOUSEHOLD, '00000000-0000-4000-8000-000000000004');
    const original = normalizedDraft();
    const record = { ...processing(original), ...membership, scopeKey: outboxScopeKey(membership) };
    const { context } = setup();
    context.scope = membership;
    context.client.rpc.mockResolvedValue({ data: receipt(), error: null });
    expect(await submitOutboxOperation(context, record)).toEqual(receipt());
    expect(context.client.rpc).toHaveBeenCalledExactlyOnceWith('run_membership_inventory_workflow', {
      p_household_id: HOUSEHOLD, p_membership_id: membership.membershipId, p_operation_id: OPERATION,
      p_workflow: 'register_normalized_purchase', p_payload: original.payload.request.p_purchase
    });
  });

  test('rejects a scoped legacy operation before any RPC or upload', async () => {
    const membership = createOutboxScope(scope.projectScope, USER, HOUSEHOLD, '00000000-0000-4000-8000-000000000004');
    const record = { ...processing(mutationDraft()), ...membership, scopeKey: outboxScopeKey(membership) };
    const { context } = setup();
    context.scope = membership;
    await expect(submitOutboxOperation(context, record)).rejects.toThrow('Unsupported membership-scoped operation');
    expect(context.client.rpc).not.toHaveBeenCalled();
  });

  test.each(['missing product', 'expense stock', 'foreign record', 'wrong purchase'])(
    'rejects a malformed receipt: %s', async fault => {
      const record = processing(normalizedDraft());
      const { context } = setup();
      const data = receipt();
      if (fault === 'missing product') data.records = data.records.filter(row => row.kind !== 'product');
      if (fault === 'expense stock') data.stockIds[1] = 'stock-b';
      if (fault === 'foreign record') data.records.push({ id: 'other', kind: 'stock' });
      if (fault === 'wrong purchase') data.purchase.id = 'other';
      context.client.rpc.mockResolvedValue({ data, error: null });
      await expect(submitOutboxOperation(context, record)).rejects.toThrow();
    }
  );
});

describe('v2 closed pantry package adjustment', () => {
  const action = 'adjust_normalized_closed_stock';

  function draft(delta = -1) {
    return createInventoryOutboxDraft(scope, {
      confirmed: false, workflow: action,
      request: { p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
        p_payload: { stockId: 'stock-a', delta } }
    }, NOW);
  }

  const receipt = {
    action, replayed: false, closed: 3,
    records: [{ id: 'stock-a', kind: 'stock' }, { id: 'op:' + OPERATION, kind: 'log' }]
  };

  test('submits the v2 RPC and accepts only its exact stock and movement IDs', async () => {
    const { context, rpc } = setup();
    rpc.mockResolvedValueOnce({ data: receipt, error: null })
      .mockResolvedValueOnce({ data: { ...receipt, records: [
        { id: 'stock-other', kind: 'stock' }, receipt.records[1]
      ] }, error: null });
    const operation = processing(draft());
    await expect(submitOutboxOperation(context, operation)).resolves.toEqual(receipt);
    expect(rpc).toHaveBeenNthCalledWith(1, action, {
      p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
      p_payload: { stockId: 'stock-a', delta: -1 }
    });
    await expect(submitOutboxOperation(context, operation)).rejects.toThrow('Receipt records do not match request');
  });

  test('rejects invalid deltas before admitting an outbox operation', () => {
    expect(() => draft(0)).toThrow('Invalid inventory delta');
    expect(() => draft(1.5)).toThrow('Invalid inventory delta');
  });
});

test('v2 shortage outbox requires every requested shopping ID in the receipt', async () => {
  const { context, rpc } = setup();
  const action = 'add_normalized_recipe_shortages';
  const entries = [
    { id: 'physical-manual:["beans","g"]', name: 'Beans', qty: 1000, unit: 'g', expected: null },
    { id: 'physical-manual:["milk","ml"]', name: 'Milk', qty: 250, unit: 'ml', expected: null }
  ];
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload: { entries } };
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW);
  const receipt = { action, replayed: false, records: entries.map(entry => ({ id: entry.id, kind: 'shopping' })) };
  rpc.mockResolvedValueOnce({ data: receipt, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, records: receipt.records.slice(0, 1) }, error: null });
  await expect(submitOutboxOperation(context, processing(draft))).resolves.toEqual(receipt);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, processing(draft))).rejects.toThrow('Receipt records do not match request');
});

test('v2 reviewed recipe purchase validates the remainder and affected stock/list/movement IDs', async () => {
  const { context, rpc } = setup();
  const action = 'confirm_normalized_recipe_purchase';
  const shopping = { id: 'physical-manual:["beans","g"]', name: 'Beans', qty: 2000, unit: 'g', done: false };
  const target = { stockId: 'stock-a', productId: 'product-a', locationId: 'location-a',
    stockUnit: 'cans', packSize: 400, packUnit: 'g' };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
    p_payload: { shopping, target, packages: 2 } };
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW);
  const receipt = { action, replayed: false, remainingQuantity: 1200, records: [
    { id: shopping.id, kind: 'shopping' }, { id: target.stockId, kind: 'stock' },
    { id: 'workflow:' + OPERATION + ':1', kind: 'log' }
  ] };
  rpc.mockResolvedValueOnce({ data: receipt, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, remainingQuantity: 0 }, error: null });
  await expect(submitOutboxOperation(context, processing(draft))).resolves.toEqual(receipt);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, processing(draft))).rejects.toThrow('Invalid normalized recipe purchase receipt');
});

test('v2 new-product recipe purchase accepts only the operation-derived product identity', async () => {
  const { context, rpc } = setup();
  const action = 'confirm_normalized_recipe_purchase';
  const shopping = { id: 'physical-manual:["beans","g"]', name: 'Beans', qty: 1000, unit: 'g', done: false };
  const target = { newProduct: true, name: 'Beans', locationId: 'location-a',
    stockUnit: 'cans', packSize: 400, packUnit: 'g' };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
    p_payload: { shopping, target, packages: 1 } };
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW);
  const productId = 'product-' + OPERATION;
  const stockId = 'stock-00000000-0000-4000-8000-000000000004';
  const receipt = { action, replayed: false, remainingQuantity: 600, productId, stockId, records: [
    { id: shopping.id, kind: 'shopping' }, { id: stockId, kind: 'stock' },
    { id: 'workflow:' + OPERATION + ':1', kind: 'log' }, { id: productId, kind: 'product' }
  ] };
  rpc.mockResolvedValueOnce({ data: receipt, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, productId: 'other-product' }, error: null });
  await expect(submitOutboxOperation(context, processing(draft))).resolves.toEqual(receipt);
  await expect(submitOutboxOperation(context, processing(draft))).rejects.toThrow('Invalid new recipe purchase product or placement');
});

test('v2 first placement validates the existing product identity without expecting a product write', async () => {
  const { context, rpc } = setup();
  const action = 'confirm_normalized_recipe_purchase';
  const shopping = { id: 'physical-manual:["beans","g"]', name: 'Beans', qty: 1000, unit: 'g', done: false };
  const target = { existingProduct: true, productId: 'product-existing', locationId: 'location-a',
    stockUnit: 'cans', packSize: 400, packUnit: 'g' };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
    p_payload: { shopping, target, packages: 1 } };
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW);
  const stockId = 'stock-existing';
  const receipt = { action, replayed: false, remainingQuantity: 600, productId: target.productId, stockId, records: [
    { id: shopping.id, kind: 'shopping' }, { id: stockId, kind: 'stock' },
    { id: 'workflow:' + OPERATION + ':1', kind: 'log' }
  ] };
  rpc.mockResolvedValueOnce({ data: receipt, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, productId: 'other-product' }, error: null });
  await expect(submitOutboxOperation(context, processing(draft))).resolves.toEqual(receipt);
  await expect(submitOutboxOperation(context, processing(draft))).rejects.toThrow('Invalid new recipe purchase product or placement');
});

test('v2 purchase with learned packaging requires its updated product in the receipt', async () => {
  const { context, rpc } = setup();
  const action = 'confirm_normalized_recipe_purchase';
  const shopping = { id: 'physical-manual:["peas","g"]', name: 'Peas', qty: 1000, unit: 'g', done: false };
  const target = { stockId: 'stock-a', productId: 'product-a', locationId: 'location-a',
    stockUnit: 'bags', packSize: null, packUnit: null };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
    p_payload: { shopping, target, packages: 1, packageDetails: { packSize: 400, packUnit: 'g' } } };
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW);
  const receipt = { action, replayed: false, remainingQuantity: 600, records: [
    { id: shopping.id, kind: 'shopping' }, { id: target.stockId, kind: 'stock' },
    { id: 'workflow:' + OPERATION + ':1', kind: 'log' }, { id: target.productId, kind: 'product' }
  ] };
  rpc.mockResolvedValueOnce({ data: receipt, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, records: receipt.records.slice(0, 3) }, error: null });
  await expect(submitOutboxOperation(context, processing(draft))).resolves.toEqual(receipt);
  await expect(submitOutboxOperation(context, processing(draft))).rejects.toThrow('Receipt records do not match request');
});

test('v2 cooking reconciles the requested meal and cook and rejects a different box', async () => {
  const { context, rpc } = setup();
  const action = 'complete_normalized_cooking';
  const payload = {
    cook: { id: 'cook:1', mealId: 'stew' }, medium: 1, small: 0,
    freezerLayoutId: 'freezer-layout:a', freezerBoxId: 'freezer-box:a'
  };
  const draft = createInventoryOutboxDraft(scope, {
    confirmed: false, workflow: action,
    request: { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload: payload }
  }, NOW);
  const receipt = {
    action, replayed: false, freezerLayoutId: payload.freezerLayoutId, freezerBoxId: payload.freezerBoxId,
    used: ['Beans ×1'], missing: [], review: [],
    records: [{ id: 'stew', kind: 'meal' }, { id: 'cook:1', kind: 'cook' },
      { id: 'stock-a', kind: 'stock' }, { id: 'workflow:' + OPERATION + ':1', kind: 'log' }]
  };
  rpc.mockResolvedValueOnce({ data: receipt, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, freezerBoxId: 'freezer-box:b' }, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, records: receipt.records.filter(record => record.kind !== 'cook') }, error: null });
  const operation = processing(draft);
  await expect(submitOutboxOperation(context, operation)).resolves.toEqual(receipt);
  expect(rpc).toHaveBeenNthCalledWith(1, action, draft.payload.request);
  await expect(submitOutboxOperation(context, operation)).rejects.toThrow('Invalid normalized cooking receipt');
  await expect(submitOutboxOperation(context, operation)).rejects.toThrow('Invalid normalized cooking receipt');
});

test('v2 cooking slot uses an exact receipt and reconciles removal from authoritative rows', async () => {
  const { context, rpc, inQuery } = setup();
  const action = 'set_normalized_cooking_slot';
  const expected = { id: 'cook:1', slot: 1, mealId: 'stew', name: 'Fictional stew', instanceId: 'old' };
  const draft = createInventoryOutboxDraft(scope, {
    confirmed: false, workflow: action,
    request: { p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
      p_payload: { slot: 1, mealId: null, expected } }
  }, NOW);
  const receipt = { action, replayed: false, slotId: 'cook:1', mealId: null, instanceId: null,
    records: [{ id: 'cook:1', kind: 'cook' }] };
  rpc.mockResolvedValueOnce({ data: receipt, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, records: [{ id: 'cook:2', kind: 'cook' }] }, error: null });
  const operation = processing(draft);
  await expect(submitOutboxOperation(context, operation)).resolves.toEqual(receipt);
  expect(rpc).toHaveBeenNthCalledWith(1, action, draft.payload.request);
  await expect(submitOutboxOperation(context, operation)).rejects.toThrow('Receipt records do not match request');
  inQuery.mockResolvedValueOnce({ data: [], count: 0, error: null });
  await expect(reconcileOutboxOperation(context, { ...operation, status: 'confirmed', receipt }))
    .resolves.toBeDefined();
  expect(inQuery).toHaveBeenCalledWith('id', ['cook:1']);
});

test('v2 ingredient assignment accepts only a receipt for the selected stock, ingredient and recipe', async () => {
  const { context, rpc } = setup();
  const action = 'assign_normalized_recipe_stock';
  const ingredients = [{ name: 'Beans', qty: 400, unit: 'g' }];
  const draft = createInventoryOutboxDraft(scope, {
    confirmed: false, workflow: action,
    request: { p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
      p_payload: { mealId: 'stew', stockId: 'frozen', index: 0, expectedIngredients: ingredients } }
  }, NOW);
  const receipt = { action, replayed: false, mealId: 'stew', stockId: 'frozen', index: 0,
    productId: 'product-00000000-0000-4000-8000-000000000003', records: [{ id: 'stew', kind: 'meal' }] };
  rpc.mockResolvedValueOnce({ data: receipt, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, stockId: 'somewhere-else' }, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, records: [{ id: 'frozen', kind: 'stock' }] }, error: null });
  const operation = processing(draft);
  await expect(submitOutboxOperation(context, operation)).resolves.toEqual(receipt);
  expect(rpc).toHaveBeenNthCalledWith(1, action, draft.payload.request);
  await expect(submitOutboxOperation(context, operation)).rejects.toThrow('Invalid normalized recipe assignment receipt');
  await expect(submitOutboxOperation(context, operation)).rejects.toThrow('Receipt records do not match request');
});

test('normalized stock transfer expects only the selected stock and freezer location', async () => {
  const { context, rpc } = setup();
  const action = 'move_normalized_stock_to_freezer';
  const payload = {
    stockId: 'peas', freezerLayoutId: 'freezer-layout:a', freezerBoxId: 'freezer-box:a',
    expectedLocationId: 'loc-00000000-0000-4000-8000-000000000004', expectedFreezerBoxId: null
  };
  const draft = createInventoryOutboxDraft(scope, {
    confirmed: false, workflow: action,
    request: { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload: payload }
  }, NOW);
  const locationId = 'loc-' + OPERATION;
  const receipt = { action, replayed: false, stockId: 'peas', freezerLayoutId: payload.freezerLayoutId, freezerBoxId: payload.freezerBoxId,
    locationId, records: [{ id: 'peas', kind: 'stock' }, { id: locationId, kind: 'location' }] };
  rpc.mockResolvedValueOnce({ data: receipt, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, freezerBoxId: 'freezer-box:b' }, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, records: [{ id: 'peas', kind: 'stock' }] }, error: null });
  const operation = processing(draft);
  await expect(submitOutboxOperation(context, operation)).resolves.toEqual(receipt);
  expect(rpc).toHaveBeenNthCalledWith(1, action, draft.payload.request);
  await expect(submitOutboxOperation(context, operation)).rejects.toThrow('Invalid normalized freezer placement receipt');
  await expect(submitOutboxOperation(context, operation)).rejects.toThrow('Receipt records do not match request');
});

test('v2 manual stock validates its exact destination and product, stock and movement IDs', async () => {
  const { context, rpc } = setup();
  const action = 'create_normalized_manual_stock';
  const locationId = 'loc-' + OPERATION;
  const stockId = 'stock-' + OPERATION;
  const productId = 'product-' + OPERATION;
  const p_payload = { name: 'Beans', ean: '', locationId, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'cans', packSize: 400, packUnit: 'g', closed: 2, opened: 1,
    openedRemaining: 150, remainingEstimated: true, min: 1, expiry: '' };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const result = { action, replayed: false, locationId, stockId, productId, freezerBoxId: null,
    records: [{ id: productId, kind: 'product' }, { id: stockId, kind: 'stock' }, { id: 'op:' + OPERATION, kind: 'log' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: result.records.slice(1) }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
  expect(() => createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request: {
    ...request, p_payload: { ...p_payload, locationId: null }
  } }, NOW)).toThrow('Invalid manual stock payload');
});

test('v2 stock edit accepts only the stock and exact movement from consuming an opened package', async () => {
  const { context, rpc } = setup();
  const action = 'edit_normalized_stock';
  const p_payload = { stockId: 'stock-a', mode: 'consumeOpened', changes: null,
    expected: { productId: 'product-a', locationId: 'location-a', freezerBoxId: null, name: 'Beans',
      packSize: 400, packUnit: 'g', stockUnit: 'cans', closed: 3, opened: 2,
      openedRemaining: 150, remainingEstimated: true, min: 1, expiry: '', notes: '' } };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const result = { action, replayed: false, stockId: 'stock-a', closed: 3, opened: 1,
    records: [{ id: 'stock-a', kind: 'stock' }, { id: 'op:' + OPERATION, kind: 'log' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, closed: 2 }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: result.records.slice(0, 1) }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid normalized stock edit receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
});

test('v2 pantry rename confirms only the requested location and name, including replay', async () => {
  const { context, rpc } = setup();
  const action = 'rename_normalized_pantry_location';
  const locationId = 'loc-' + OPERATION;
  const p_payload = { locationId, expectedName: 'Schrank 1', name: 'Dry ingredients' };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const result = { action, replayed: false, locationId, name: p_payload.name,
    records: [{ id: locationId, kind: 'location' }], used: [], missing: [] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, replayed: true }, error: null })
    .mockResolvedValueOnce({ data: { ...result, name: 'Different' }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [...result.records, { id: 'stock-a', kind: 'stock' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).resolves.toEqual({ ...result, replayed: true });
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid pantry location rename receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid pantry location rename receipt');
  expect(() => createInventoryOutboxDraft(scope, { confirmed: false, workflow: action,
    request: { ...request, p_payload: { ...p_payload, name: ' ' } } }, NOW)).toThrow('Invalid pantry location rename payload');
});

test.each([
  { mode: 'create', name: 'Coffee shelf' },
  { mode: 'delete', locationId: 'loc-' + OPERATION, expectedName: 'Coffee shelf' }
])('v2 pantry lifecycle requires the exact receipt for $mode', async p_payload => {
  const { context, rpc } = setup();
  const action = 'manage_normalized_pantry_location';
  const locationId = 'loc-' + OPERATION;
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW);
  const record = processing(draft);
  const result = { action, replayed: false, mode: p_payload.mode, locationId, records: [{ id: locationId, kind: 'location' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, replayed: true }, error: null })
    .mockResolvedValueOnce({ data: { ...result, mode: 'other' }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [{ id: locationId, kind: 'stock' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).resolves.toEqual({ ...result, replayed: true });
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid pantry location mutation receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
  expect(() => createInventoryOutboxDraft(scope, { confirmed: false, workflow: action,
    request: { ...request, p_payload: { ...p_payload, unexpected: true } } }, NOW))
    .toThrow('Invalid pantry location mutation payload');
});

test.each([0,2])('v2 stock deletion verifies exact receipt for quantity %s', async closed => {
  const { context, rpc } = setup();
  const action = 'delete_normalized_stock';
  const p_payload = { stockId: 'stock-a',
    expected: { productId: 'product-a', locationId: 'location-a', freezerBoxId: null, name: 'Beans',
      packSize: null, packUnit: null, stockUnit: 'cans', closed, opened: 0, openedRemaining: null,
      remainingEstimated: false, min: 0, expiry: '', notes: '' } };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const result = { action, replayed: false, stockId: 'stock-a', quantity: closed,
    records: [{ id: 'stock-a', kind: 'stock' }, ...(closed ? [{ id: 'op:' + OPERATION, kind: 'log' }] : [])] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, replayed: true }, error: null })
    .mockResolvedValueOnce({ data: { ...result, quantity: closed + 1 }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [{ id: 'product-a', kind: 'product' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).resolves.toEqual({ ...result, replayed: true });
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid normalized stock deletion receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
});

test('existing product placement validates exact stock and movement without a product write', async () => {
  const { context, rpc } = setup();
  const action = 'create_existing_normalized_stock';
  const p_payload = { productId: 'product-' + USER, locationId: 'loc-' + HOUSEHOLD,
    stockUnit: 'bags', packSize: null, packUnit: null, closed: 3, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: '' };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const result = { action, replayed: false, stockId: 'stock-' + OPERATION,
    productId: p_payload.productId, locationId: p_payload.locationId,
    records: [{ id: 'stock-' + OPERATION, kind: 'stock' }, { id: 'op:' + OPERATION, kind: 'log' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, productId: 'product-' + OPERATION }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [...result.records, { id: p_payload.productId, kind: 'product' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid existing product placement receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
});

test('v2 manual shopping add accepts only the new shopping row, including replay', async () => {
  const { context, rpc } = setup();
  const action = 'add_normalized_manual_shopping_item';
  const p_payload = { name: 'Café y té' };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const shoppingId = 'manual-shopping:' + OPERATION;
  const result = { action, replayed: false, shoppingId, records: [{ id: shoppingId, kind: 'shopping' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, replayed: true }, error: null })
    .mockResolvedValueOnce({ data: { ...result, shoppingId: 'auto:another' }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [...result.records, { id: 'existing', kind: 'stock' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).resolves.toEqual({ ...result, replayed: true });
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid manual shopping item receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');

  expect(() => createInventoryOutboxDraft(scope, { confirmed: false, workflow: action,
    request: { ...request, p_payload: { ...p_payload, stockId: 'unrelated' } } }, NOW))
    .toThrow('Invalid manual shopping item payload');
});

test('v2 promotion proposal permits only exact shopping row with stable replay identity', async () => {
  const { context, rpc } = setup();
  const action = 'add_promotion_to_shopping';
  const p_payload = { id:'00000000-0000-4000-8000-000000000001',revision:2,packages:3 };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed:false, workflow:action, request }, NOW));
  const shoppingId = 'offer-shopping:' + OPERATION;
  const result = { action,replayed:false,shoppingId,records:[{id:shoppingId,kind:'shopping'}] };
  rpc.mockResolvedValueOnce({data:result,error:null})
    .mockResolvedValueOnce({data:{...result,replayed:true},error:null})
    .mockResolvedValueOnce({data:{...result,records:[...result.records,{id:'unrelated',kind:'purchase'}]},error:null});
  await expect(submitOutboxOperation(context,record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1,action,request);
  await expect(submitOutboxOperation(context,record)).resolves.toEqual({...result,replayed:true});
  await expect(submitOutboxOperation(context,record)).rejects.toThrow('Receipt records do not match request');
  expect(()=>createInventoryOutboxDraft(scope,{confirmed:false,workflow:action,
    request:{...request,p_payload:{...p_payload,packages:0}}},NOW)).toThrow('Invalid promotion shopping payload');
});

test('v2 manual shopping checkbox validates the exact shopping row and requested status', async () => {
  const { context, rpc } = setup();
  const action = 'set_normalized_manual_shopping_checked';
  const id = 'manual-shopping:' + OPERATION;
  const expected = { id, name: 'Café y té', qty: 1, done: false };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload: { id, expected, checked: true } };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const result = { action, replayed: false, shoppingId: id, checked: true, records: [{ id, kind: 'shopping' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, replayed: true }, error: null })
    .mockResolvedValueOnce({ data: { ...result, checked: false }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [...result.records, { id: 'unrelated', kind: 'stock' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).resolves.toEqual({ ...result, replayed: true });
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid manual shopping check receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
});

test('v2 manual shopping edit accepts only the confirmed name, quantity, and shopping row', async () => {
  const { context, rpc } = setup();
  const action = 'edit_normalized_manual_shopping_item';
  const id = 'manual-shopping:' + OPERATION;
  const expected = { id, name: 'Café', qty: 1, done: false };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
    p_payload: { id, expected, name: 'Té', qty: 2.5 } };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const result = { action, replayed: false, shoppingId: id, name: 'Té', qty: 2.5, records: [{ id, kind: 'shopping' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, replayed: true }, error: null })
    .mockResolvedValueOnce({ data: { ...result, qty: 3 }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [{ id: 'foreign', kind: 'shopping' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).resolves.toEqual({ ...result, replayed: true });
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid manual shopping edit receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');

  expect(() => createInventoryOutboxDraft(scope, { confirmed: false, workflow: action,
    request: { ...request, p_payload: { ...request.p_payload, qty: 0 } } }, NOW))
    .toThrow('Invalid manual shopping edit payload');
});

test('v2 manual shopping removal reconciles the exact deleted row', async () => {
  const { context, rpc } = setup();
  const action = 'delete_normalized_manual_shopping_item';
  const id = 'manual-shopping:' + OPERATION;
  const expected = { id, name: 'Café', qty: 1, done: true };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload: { id, expected } };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const result = { action, replayed: false, shoppingId: id, deleted: true, records: [{ id, kind: 'shopping' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, deleted: false }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [{ id: 'foreign', kind: 'shopping' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid manual shopping removal receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
});

test('v2 recipe metadata mutation reconciles only the requested meal and rejects physical changes', async () => {
  const { context, rpc } = setup();
  const action = 'mutate_normalized_recipe';
  const id = 'meal-a';
  const expected = { id, name: 'Soup', portions: 0, small: 0 };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
    p_payload: { id, expected, changes: { name: 'New soup' } } };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const result = { action, replayed: false, recipeId: id, deleted: false, records: [{ id, kind: 'meal' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, replayed: true }, error: null })
    .mockResolvedValueOnce({ data: { ...result, deleted: true }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [{ id: 'foreign', kind: 'meal' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).resolves.toEqual({ ...result, replayed: true });
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid normalized recipe mutation receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');

  expect(() => createInventoryOutboxDraft(scope, { confirmed: false, workflow: action,
    request: { ...request, p_payload: { id, expected, changes: { portions: 1 } } } }, NOW))
    .toThrow('Invalid normalized recipe mutation');
  const deletion = { ...request, p_payload: { id, expected, changes: null } };
  const deleted = { ...result, deleted: true };
  rpc.mockResolvedValueOnce({ data: deleted, error: null });
  await expect(submitOutboxOperation(context, processing(createInventoryOutboxDraft(scope,
    { confirmed: false, workflow: action, request: deletion }, NOW)))).resolves.toEqual(deleted);
});

test('v2 cleanup validates the deletion count and every completed shopping identity', async () => {
  const { context, rpc } = setup();
  const action = 'clear_normalized_completed_shopping_items';
  const items = ['one','two'].map(id => ({ id, name: 'Fictional ' + id, qty: 1, done: true }));
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload: { items } };
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW);
  const record = processing(draft);
  const records = items.map(({ id }) => ({ id, kind: 'shopping' }));
  const result = { action, replayed: false, deletedCount: 2, records };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, deletedCount: 1 }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [{ id: 'missing', kind: 'shopping' }, records[1]] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid completed shopping cleanup receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
});

test('v2 suggestion visibility confirms only the requested dismissal record', async () => {
  const { context, rpc } = setup();
  const action = 'set_normalized_shopping_suggestion_visibility';
  const id = 'auto:fixture-stock';
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION,
    p_payload: { id, name: 'Fictional rice', qty: 2, hidden: true } };
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW);
  const record = processing(draft);
  const result = { action, replayed: false, requirementId: id, hidden: true,
    records: [{ id: 'dismiss:' + id, kind: 'shopping' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, hidden: false }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [{ id, kind: 'shopping' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid shopping suggestion visibility receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
});

test('v2 freezer adjustment confirms the exact meal, size, delta and movement', async () => {
  const { context, rpc } = setup();
  const action = 'adjust_normalized_freezer_portion';
  const p_payload = { mealId: 'fixture-stew', size: 'S', delta: -1 };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW);
  const record = processing(draft);
  const result = { action, replayed: false, ...p_payload, records: [
    { id: p_payload.mealId, kind: 'meal' }, { id: 'op:' + OPERATION, kind: 'log' }
  ] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, size: 'M' }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: result.records.slice(0, 1) }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid freezer portion adjustment receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
});

test('v2 dated reservations accept only the selected plan and confirmed quantity', async () => {
  const { context, rpc } = setup();
  const action = 'set_normalized_dated_meal_plan';
  const date = '2027-01-19';
  const planId = 'plan:' + date;
  const p_payload = { date, mealId: 'fixture-soup', portions: 2, expected: null };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW);
  const record = processing(draft);
  const result = { action, replayed: false, planId, mealId: p_payload.mealId, portions: 2,
    records: [{ id: planId, kind: 'plan' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, portions: 1 }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: [{ id: planId, kind: 'meal' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid dated meal plan receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
});

test('v2 restock purchase outbox insists on the exact remainder and only the linked records', async () => {
  const { context, rpc } = setup();
  const action = 'mutate_normalized_restock_shopping_item';
  const id = 'restock:' + OPERATION;
  const shopping = { id, name: 'Beans', qty: 2, unit: 'cans', done: false, stockId: 'stock-a', productId: 'product-a' };
  const p_payload = { mode: 'purchase', shopping, expectedCheck: null,
    target: { stockId: 'stock-a', productId: 'product-a', locationId: 'loc-a', stockUnit: 'cans' }, packages: 1 };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const result = { action, replayed: false, mode: 'purchase', shoppingId: id, addedPackages: 1, remainingQuantity: 1,
    records: [{ id: 'check:' + id, kind: 'shopping' }, { id, kind: 'shopping' },
      { id: 'stock-a', kind: 'stock' }, { id: 'workflow:' + OPERATION + ':1', kind: 'log' }] };
  rpc.mockResolvedValueOnce({ data: result, error: null })
    .mockResolvedValueOnce({ data: { ...result, replayed: true }, error: null })
    .mockResolvedValueOnce({ data: { ...result, remainingQuantity: 0 }, error: null })
    .mockResolvedValueOnce({ data: { ...result, records: result.records.slice(1) }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).resolves.toEqual({ ...result, replayed: true });
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Invalid normalized restock purchase receipt');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
  expect(() => createInventoryOutboxDraft(scope, { confirmed: false, workflow: action,
    request: { ...request, p_payload: { ...p_payload, target: { ...p_payload.target, stockId: 'other' } } } }, NOW))
    .toThrow('Invalid normalized restock shopping mutation');
});

test('automatic kitchen workflow reconciles exactly the requested layout, created and replaced locations', async () => {
  const { context, rpc, inQuery } = setup();
  const action = 'save_normalized_kitchen_layout_with_locations';
  const id = 'kitchen-layout:household';
  const auto = 'loc-00000000-0000-4000-8000-000000000004';
  const old = { id, walls: [{ name: 'Fixture wall', furniture: [{ id: 'old', type: 'shelf', locationId: 'loc-old' }] }] };
  const next = { id, walls: [{ name: 'Fixture wall', furniture: [{ id: 'old', type: 'shelf', locationId: 'loc-manual' },
    { id: 'new', type: 'fruit-bowl', locationId: null }] }] };
  const p_payload = { expected: old, next, autoLocations: [{ itemId: 'new', locationId: auto }] };
  const request = { p_household_id: HOUSEHOLD, p_operation_id: OPERATION, p_payload };
  const record = processing(createInventoryOutboxDraft(scope, { confirmed: false, workflow: action, request }, NOW));
  const receipt = { action, replayed: false, used: [], missing: [],
    createdLocations: [{ itemId: 'new', locationId: auto, name: 'Fixture wall – Bowl' }],
    deletedLocations: ['loc-old'],
    records: [{ id, kind: 'kitchen_layout' }, { id: auto, kind: 'location' }, { id: 'loc-old', kind: 'location' }] };
  rpc.mockResolvedValueOnce({ data: receipt, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, replayed: true }, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, deletedLocations: ['loc-manual'] }, error: null })
    .mockResolvedValueOnce({ data: { ...receipt, records: [...receipt.records, { id: 'unrelated', kind: 'stock' }] }, error: null });
  await expect(submitOutboxOperation(context, record)).resolves.toEqual(receipt);
  expect(rpc).toHaveBeenNthCalledWith(1, action, request);
  await expect(submitOutboxOperation(context, record)).resolves.toEqual({ ...receipt, replayed: true });
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Unexpected deleted kitchen location');
  await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
  const actual = structuredClone(next);
  actual.walls[0].furniture[1].locationId = auto;
  const rows = [{ id, kind: 'kitchen_layout', data: actual },
    { id: auto, kind: 'location', data: { id: auto, type: 'custom', customName: 'Fixture wall – Bowl' } }];
  inQuery.mockResolvedValueOnce({ data: rows, count: 2, error: null });
  await expect(reconcileOutboxOperation(context, { ...record, status: 'confirmed', receipt }))
    .resolves.toEqual({ rows, missing: [['loc-old', 'location']] });
  expect(inQuery).toHaveBeenCalledWith('id', [id, auto, 'loc-old']);
  expect(() => createInventoryOutboxDraft(scope, { confirmed: false, workflow: action,
    request: { ...request, p_payload: { ...p_payload, autoLocations: [] } } }, NOW))
    .toThrow('Invalid automatic kitchen locations');
});

test('pantry relocation receipt validates exact source, destination, quantities and movement provenance', async () => {
  const {context,rpc}=setup();
  const action='move_normalized_pantry_stock';
  const locationId='loc-00000000-0000-4000-8000-000000000009';
  const expected={name:'Fixture rice',productId:'product-a',locationId:'loc-00000000-0000-4000-8000-000000000004',
    freezerBoxId:null,stockUnit:'packages',packSize:400,packUnit:'g',closed:3,opened:2,openedRemaining:500,
    remainingEstimated:true,min:0,expiry:'',notes:''};
  const payload={stockId:'source',expected,locationId,destination:null,closed:1,opened:1,openedRemaining:200};
  const request={p_household_id:HOUSEHOLD,p_operation_id:OPERATION,p_payload:payload};
  const operation=processing(createInventoryOutboxDraft(scope,{workflow:action,confirmed:false,request},NOW));
  const result={action,replayed:false,stockId:'source',destinationStockId:'stock-'+OPERATION,sourceDeleted:false,
    locationId,closed:1,opened:1,openedRemaining:200,records:[{id:'source',kind:'stock'},{id:'stock-'+OPERATION,kind:'stock'},{id:'op:'+OPERATION,kind:'log'}]};
  rpc.mockResolvedValueOnce({data:result,error:null}).mockResolvedValueOnce({data:{...result,openedRemaining:201},error:null})
    .mockResolvedValueOnce({data:{...result,records:result.records.slice(1)},error:null});
  await expect(submitOutboxOperation(context,operation)).resolves.toEqual(result);
  await expect(submitOutboxOperation(context,operation)).rejects.toThrow('Invalid pantry stock transfer receipt');
  await expect(submitOutboxOperation(context,operation)).rejects.toThrow('Receipt records do not match request');
});
