import { describe, expect, test } from 'vitest';
import {
  OUTBOX_SCHEMA_VERSION,
  OPERATION_TYPES,
  cloneOperationPayload,
  createInventoryOutboxDraft,
  createOutboxScope,
  outboxScopeKey
} from '../../src/services/outbox/operationContract.js';

const USER = '00000000-0000-4000-8000-000000000001';
const OTHER_USER = '00000000-0000-4000-8000-000000000002';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000003';
const OTHER_HOUSEHOLD = '00000000-0000-4000-8000-000000000004';
const OPERATION = '00000000-0000-4000-8000-000000000005';
const PROJECT = 'https://fictional.example';
const NOW = 1797000000000;

function scope() {
  return createOutboxScope(PROJECT, USER, HOUSEHOLD);
}

function adjustment() {
  return {
    request: {
      p_household_id: HOUSEHOLD,
      p_operation_id: OPERATION,
      p_item_id: 'fictional-stock',
      p_quantity: 'closed',
      p_delta: 5
    },
    confirmed: false
  };
}

function workflow() {
  return {
    workflow: 'confirm_shopping_purchase',
    request: {
      p_household_id: HOUSEHOLD,
      p_operation_id: OPERATION,
      p_payload: {
        stockId: 'fictional-stock',
        quantity: 5,
        expected: {
          closed: 1,
          opened: 0,
          min: 6,
          unit: 'Stk'
        }
      }
    },
    confirmed: false
  };
}

describe('DB-02: Outbox scope', () => {
  test('normalizes the project origin', () => {
    expect(
      createOutboxScope(PROJECT + '/', USER, HOUSEHOLD)
    ).toEqual(scope());
  });

  test('separates users, households and projects', () => {
    const keys = [
      scope(),
      createOutboxScope(PROJECT, OTHER_USER, HOUSEHOLD),
      createOutboxScope(PROJECT, USER, OTHER_HOUSEHOLD),
      createOutboxScope(
        'https://other.example',
        USER,
        HOUSEHOLD
      )
    ].map(outboxScopeKey);

    expect(new Set(keys).size).toBe(4);
  });

  test.each([
    '',
    'not-a-url',
    'ftp://fictional.example',
    'https://user:password@fictional.example',
    'https://fictional.example?token=fictional',
    'https://fictional.example/#secret',
    'https://fictional.example/path'
  ])('rejects invalid project URL: %s', value => {
    expect(() => createOutboxScope(value, USER, HOUSEHOLD))
      .toThrow(TypeError);
  });

  test.each(['', null, undefined, 'invalid-id'])(
    'rejects invalid user identity: %s',
    value => {
      expect(() => createOutboxScope(PROJECT, value, HOUSEHOLD))
        .toThrow(TypeError);
    }
  );

  test('rejects an invalid household identity', () => {
    expect(() => createOutboxScope(PROJECT, USER, ''))
      .toThrow(TypeError);
  });

  test('scope cannot be modified', () => {
    expect(Object.isFrozen(scope())).toBe(true);
  });
});

describe('DB-02: Serializable payload', () => {
  test('preserves nested JSON data', () => {
    const original = {
      text: 'fictional',
      numbers: [1, 2, 3],
      nested: {
        enabled: true,
        absent: null
      }
    };

    const cloned = cloneOperationPayload(original);

    expect(cloned).toEqual(original);
    expect(cloned).not.toBe(original);
    expect(cloned.nested).not.toBe(original.nested);
    expect(cloned.numbers).not.toBe(original.numbers);
  });

  test.each([
    undefined,
    NaN,
    Infinity,
    -Infinity,
    1n,
    Symbol('fictional'),
    () => {},
    new Date(),
    new Map(),
    new Set()
  ])('rejects non-JSON values', value => {
    expect(() => cloneOperationPayload({ value }))
      .toThrow(TypeError);
  });

  test('rejects circular references', () => {
    const value = {};
    value.self = value;

    expect(() => cloneOperationPayload(value))
      .toThrow(TypeError);
  });

  test('accepts shared non-circular references', () => {
    const shared = { quantity: 2 };

    expect(
      cloneOperationPayload({ first: shared, second: shared })
    ).toEqual({
      first: { quantity: 2 },
      second: { quantity: 2 }
    });
  });

  test('rejects sparse arrays', () => {
    expect(() => cloneOperationPayload(new Array(2)))
      .toThrow(TypeError);
  });

  test('rejects arrays with extra properties', () => {
    const array = [1];
    array.extra = 2;

    expect(() => cloneOperationPayload(array))
      .toThrow(TypeError);
  });

  test('rejects accessors without executing them', () => {
    const value = {};

    Object.defineProperty(value, 'secret', {
      enumerable: true,
      get() {
        throw new Error('Accessor must not execute');
      }
    });

    expect(() => cloneOperationPayload(value))
      .toThrow(TypeError);
  });

  test('preserves special object keys without changing prototypes', () => {
    const value = JSON.parse(
      '{"__proto__":{"fictional":true}}'
    );

    const cloned = cloneOperationPayload(value);

    expect(Object.hasOwn(cloned, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(cloned)).toBe(Object.prototype);
    expect(cloned.fictional).toBeUndefined();
  });
});

describe('DB-02: Inventory operation contracts', () => {
  test('preserves the original atomic adjustment request', () => {
    const operation = adjustment();
    const draft = createInventoryOutboxDraft(scope(), operation, NOW);

    expect(draft).toEqual({
      schemaVersion: OUTBOX_SCHEMA_VERSION,
      operationId: OPERATION,
      ...scope(),
      type: OPERATION_TYPES.INVENTORY_ADJUSTMENT,
      payload: {
        rpc: 'adjust_inventory_quantity',
        request: operation.request
      },
      createdAt: NOW
    });
  });

  test('preserves the BUG-01 shopping purchase request', () => {
    const operation = workflow();
    const draft = createInventoryOutboxDraft(scope(), operation, NOW);

    expect(draft.type).toBe(OPERATION_TYPES.INVENTORY_WORKFLOW);
    expect(draft.operationId).toBe(OPERATION);
    expect(draft.payload.rpc).toBe('confirm_shopping_purchase');
    expect(draft.payload.request).toEqual(operation.request);
  });

  test('survives a JSON serialization round trip', () => {
    const draft = createInventoryOutboxDraft(scope(), workflow(), NOW);

    expect(JSON.parse(JSON.stringify(draft))).toEqual(draft);
  });

  test('does not acknowledge persistence prematurely', () => {
    const draft = createInventoryOutboxDraft(scope(), adjustment(), NOW);

    expect(draft).not.toHaveProperty('sequence');
    expect(draft).not.toHaveProperty('status');
  });

  test('keeps the original UUID during repeated serialization', () => {
    const first = createInventoryOutboxDraft(
      scope(), adjustment(), NOW
    );

    const second = createInventoryOutboxDraft(
      scope(), adjustment(), NOW + 100
    );

    expect(second.operationId).toBe(first.operationId);
    expect(second.payload).toEqual(first.payload);
  });

  test('excludes runtime references and callbacks', () => {
    const operation = {
      ...adjustment(),
      scope: { epoch: 5 },
      onSuccess: () => {},
      token: Symbol('fictional')
    };

    const draft = createInventoryOutboxDraft(scope(), operation, NOW);

    expect(draft).not.toHaveProperty('onSuccess');
    expect(draft).not.toHaveProperty('token');
    expect(draft).not.toHaveProperty('scope');
    expect(draft).not.toHaveProperty('epoch');
  });

  test('isolates the payload from later input mutation', () => {
    const operation = workflow();
    const draft = createInventoryOutboxDraft(scope(), operation, NOW);

    operation.request.p_payload.expected.closed = 99;

    expect(draft.payload.request.p_payload.expected.closed)
      .toBe(1);

    expect(
      Object.isFrozen(draft.payload.request.p_payload.expected)
    ).toBe(true);
  });

  test('rejects operations belonging to another household', () => {
    const operation = adjustment();
    operation.request.p_household_id = OTHER_HOUSEHOLD;

    expect(() => createInventoryOutboxDraft(scope(), operation, NOW))
      .toThrow('Operation household mismatch');
  });

  test('rejects confirmed operations as new drafts', () => {
    const operation = { ...adjustment(), confirmed: true };

    expect(() => createInventoryOutboxDraft(scope(), operation, NOW))
      .toThrow(TypeError);
  });

  test('rejects an invalid operation ID', () => {
    const operation = adjustment();
    operation.request.p_operation_id = '';

    expect(() => createInventoryOutboxDraft(scope(), operation, NOW))
      .toThrow(TypeError);
  });

  test.each([0, 0.5, NaN, Infinity, 2147483648, -2147483649])(
    'rejects invalid inventory delta: %s',
    delta => {
      const operation = adjustment();
      operation.request.p_delta = delta;

      expect(() => createInventoryOutboxDraft(scope(), operation, NOW))
        .toThrow(TypeError);
    }
  );

  test('preserves negative inventory adjustments', () => {
    const operation = adjustment();
    operation.request.p_delta = -2;

    const draft = createInventoryOutboxDraft(scope(), operation, NOW);

    expect(draft.payload.request.p_delta).toBe(-2);
  });

  test('rejects unknown inventory quantities', () => {
    const operation = adjustment();
    operation.request.p_quantity = 'absolute';

    expect(() => createInventoryOutboxDraft(scope(), operation, NOW))
      .toThrow(TypeError);
  });

  test('rejects an empty item ID', () => {
    const operation = adjustment();
    operation.request.p_item_id = ' ';

    expect(() => createInventoryOutboxDraft(scope(), operation, NOW))
      .toThrow(TypeError);
  });

  test('rejects unexpected request fields', () => {
    const operation = adjustment();
    operation.request.unexpected = true;

    expect(() => createInventoryOutboxDraft(scope(), operation, NOW))
      .toThrow(TypeError);
  });

  test('rejects unsupported workflow actions', () => {
    const operation = workflow();
    operation.workflow = 'unsupported_rpc';

    expect(() => createInventoryOutboxDraft(scope(), operation, NOW))
      .toThrow(TypeError);
  });

  test('rejects malformed workflow payloads', () => {
    const operation = workflow();
    operation.request.p_payload = [];

    expect(() => createInventoryOutboxDraft(scope(), operation, NOW))
      .toThrow(TypeError);
  });

  test('rejects invalid timestamps', () => {
    expect(() => createInventoryOutboxDraft(scope(), adjustment(), -1))
      .toThrow(TypeError);
  });
});
