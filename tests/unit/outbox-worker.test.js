import {
  describe,
  expect,
  test,
  vi
} from 'vitest';

import {
  IDBFactory
} from 'fake-indexeddb';

import {
  createOutboxScope,
  createInventoryOutboxDraft
} from '../../src/services/outbox/operationContract.js';

import {
  openOutboxRepository
} from '../../src/services/outbox/outboxRepository.js';

import {
  createOutboxWorker
} from '../../src/services/outbox/outboxWorker.js';

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const NOW = 1797000000000;

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

function operationId(number = 1) {
  return '00000000-0000-4000-8000-' +
    String(number).padStart(12, '0');
}

function draft(number = 1) {
  return createInventoryOutboxDraft(
    scope,
    {
      confirmed: false,
      request: {
        p_household_id: HOUSEHOLD,
        p_operation_id: operationId(number),
        p_item_id: 'fictional-stock',
        p_quantity: 'closed',
        p_delta: 2
      }
    },
    NOW
  );
}

function response(number = 1, replayed = false) {
  return {
    error: null,
    data: {
      kind: 'stock',
      item: {
        id: 'fictional-stock'
      },
      movement: {
        id: 'op:' + operationId(number)
      },
      replayed
    }
  };
}

// A deterministic lock double, not a real browser Web Lock.
function createLockDouble() {
  const held = new Set();

  return {
    request: vi.fn(async (name, options, callback) => {
      if (
        options.mode !== 'exclusive' ||
        options.ifAvailable !== true
      ) {
        throw new Error('Unexpected lock options');
      }

      if (held.has(name)) {
        return callback(null);
      }

      held.add(name);

      try {
        return await callback({ name });
      } finally {
        held.delete(name);
      }
    })
  };
}

async function setup() {
  const repository = await openOutboxRepository({
    factory: new IDBFactory()
  });

  const locks = createLockDouble();

  const rpc = vi.fn().mockResolvedValue(response());

  const context = {
    scope,
    client: { rpc },
    isCurrent: vi.fn(() => true),
    verifyAuthorization: vi.fn(async () => true),
    reconcileConfirmed: vi.fn(async () => true)
  };

  let now = NOW;

  function worker(overrides = {}) {
    return createOutboxWorker({
      repository,
      context,
      locks,
      clock: () => now,
      random: () => 1,
      ...overrides
    });
  }

  return {
    repository,
    context,
    rpc,
    locks,
    worker,
    advance: milliseconds => {
      now += milliseconds;
    },
    get: number => repository.get(
      scope,
      operationId(number)
    )
  };
}

describe('DB-02: Persistent outbox worker', () => {
  test('returns idle when no operations are pending', async () => {
    const f = await setup();

    try {
      expect(await f.worker().processNext()).toEqual({
        outcome: 'idle'
      });

      expect(f.rpc).not.toHaveBeenCalled();
    } finally {
      f.repository.close();
    }
  });

  test('persists processing before sending the RPC', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      f.rpc.mockImplementation(async () => {
        const saved = await f.get();

        expect(saved.status).toBe('processing');
        expect(saved.attempts).toBe(1);

        return response();
      });

      const result = await f.worker().processNext();

      expect(result.outcome).toBe('confirmed');

      const saved = await f.get();

      expect(saved.status).toBe('confirmed');
      expect(saved.receipt).not.toBeNull();
      expect(saved.operationId).toBe(operationId());

      expect(f.rpc).toHaveBeenCalledTimes(1);
    } finally {
      f.repository.close();
    }
  });

  test('reconciles a confirmed operation without submitting it again', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      const worker = f.worker();

      await worker.processNext();

      const result = await worker.processNext();

      expect(result.outcome).toBe('completed');
      expect((await f.get()).status).toBe('completed');

      expect(f.rpc).toHaveBeenCalledTimes(1);

      expect(f.context.reconcileConfirmed)
        .toHaveBeenCalledTimes(1);
    } finally {
      f.repository.close();
    }
  });

  test('does not send an RPC when processing persistence fails', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      const repository = {
        ...f.repository,
        transition: vi.fn().mockRejectedValue(
          new Error('Fictional storage failure')
        )
      };

      await expect(
        f.worker({ repository }).processNext()
      ).rejects.toThrow('storage failure');

      expect(f.rpc).not.toHaveBeenCalled();
      expect((await f.get()).status).toBe('pending');
    } finally {
      f.repository.close();
    }
  });

  test('retains the original UUID if confirmation persistence fails', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      const repository = {
        ...f.repository,
        transition: async (...args) => {
          if (args[3].type === 'confirm') {
            throw new Error('Fictional confirmation storage failure');
          }

          return f.repository.transition(...args);
        }
      };

      await expect(
        f.worker({ repository }).processNext()
      ).rejects.toThrow('confirmation storage failure');

      expect((await f.get()).status).toBe('processing');

      const worker = f.worker();

      expect(
        (await worker.processNext()).outcome
      ).toBe('retry_wait');

      expect(f.rpc).toHaveBeenCalledTimes(1);

      f.advance(1000);

      f.rpc.mockResolvedValue(response(1, true));

      expect(
        (await worker.processNext()).outcome
      ).toBe('confirmed');

      expect(f.rpc).toHaveBeenCalledTimes(2);

      expect(f.rpc.mock.calls[0])
        .toEqual(f.rpc.mock.calls[1]);

      expect((await f.get()).operationId)
        .toBe(operationId());
    } finally {
      f.repository.close();
    }
  });

  test('does not dispatch without verified authorization', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      f.context.verifyAuthorization.mockResolvedValue(false);

      expect(
        (await f.worker().processNext()).outcome
      ).toBe('authorization_required');

      expect(f.rpc).not.toHaveBeenCalled();

      expect((await f.get()).status).toBe('pending');
    } finally {
      f.repository.close();
    }
  });

  test('stops if the active identity changes during authorization', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      f.context.verifyAuthorization.mockImplementation(
        async () => {
          f.context.isCurrent.mockReturnValue(false);
          return true;
        }
      );

      expect(
        (await f.worker().processNext()).outcome
      ).toBe('inactive');

      expect(f.rpc).not.toHaveBeenCalled();

      expect((await f.get()).status).toBe('pending');
    } finally {
      f.repository.close();
    }
  });

  test('persists a late receipt under its original scope', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      f.rpc.mockImplementation(async () => {
        f.context.isCurrent.mockReturnValue(false);
        return response();
      });

      const worker = f.worker();

      expect(
        (await worker.processNext()).outcome
      ).toBe('confirmed');

      expect(
        (await worker.processNext()).outcome
      ).toBe('inactive');

      expect((await f.get()).status).toBe('confirmed');

      expect(f.context.reconcileConfirmed)
        .not.toHaveBeenCalled();
    } finally {
      f.repository.close();
    }
  });

  test('fails closed without a safe lock provider', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      expect(
        (await f.worker({
          locks: null
        }).processNext()).outcome
      ).toBe('coordination_unavailable');

      expect(f.rpc).not.toHaveBeenCalled();

      expect((await f.get()).status).toBe('pending');
    } finally {
      f.repository.close();
    }
  });

  test('prevents a second worker from submitting concurrently', async () => {
    const f = await setup();

    let releaseRpc;
    let markStarted;

    const started = new Promise(resolve => {
      markStarted = resolve;
    });

    try {
      await f.repository.enqueue(draft());

      f.rpc.mockImplementation(() => new Promise(resolve => {
        releaseRpc = resolve;
        markStarted();
      }));

      const first = f.worker();
      const second = f.worker();

      const active = first.processNext();

      await started;

      try {
        expect(
          (await second.processNext()).outcome
        ).toBe('worker_busy');

        expect(f.rpc).toHaveBeenCalledTimes(1);
      } finally {
        releaseRpc(response());
        await active;
      }

      expect((await f.get()).status).toBe('confirmed');
    } finally {
      f.repository.close();
    }
  });

  test('preserves FIFO ordering across a temporary failure', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft(1));
      await f.repository.enqueue(draft(2));

      f.rpc.mockRejectedValueOnce(
        new TypeError('Fictional network failure')
      );

      const worker = f.worker();

      expect(
        (await worker.processNext()).outcome
      ).toBe('retry_wait');

      expect(
        (await worker.processNext()).outcome
      ).toBe('retry_wait');

      expect(f.rpc).toHaveBeenCalledTimes(1);

      expect((await f.get(2)).status).toBe('pending');

      f.advance(1000);

      expect(
        (await worker.processNext()).outcome
      ).toBe('confirmed');

      expect((await f.get(2)).status).toBe('pending');

      expect(
        (await worker.processNext()).outcome
      ).toBe('completed');

      f.rpc.mockResolvedValue(response(2));

      expect(
        (await worker.processNext()).outcome
      ).toBe('confirmed');

      expect((await f.get(2)).status).toBe('confirmed');
    } finally {
      f.repository.close();
    }
  });

  test('does not skip an unresolved conflict', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft(1));
      await f.repository.enqueue(draft(2));

      f.rpc.mockResolvedValue({
        data: null,
        error: {
          code: 'PT409'
        }
      });

      const worker = f.worker();

      expect(
        (await worker.processNext()).outcome
      ).toBe('conflict');

      expect(
        (await worker.processNext()).outcome
      ).toBe('conflict');

      expect(f.rpc).toHaveBeenCalledTimes(1);

      expect((await f.get(2)).status).toBe('pending');
    } finally {
      f.repository.close();
    }
  });

  test('retries reconciliation independently from submission', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      const worker = f.worker();

      await worker.processNext();

      f.context.reconcileConfirmed.mockRejectedValueOnce(
        new TypeError('Fictional read failure')
      );

      expect(
        (await worker.processNext()).outcome
      ).toBe('confirmed');

      expect((await f.get()).reconciliationAttempts)
        .toBe(1);

      expect(f.rpc).toHaveBeenCalledTimes(1);

      await worker.processNext();

      expect(f.context.reconcileConfirmed)
        .toHaveBeenCalledTimes(1);

      f.advance(1000);

      expect(
        (await worker.processNext()).outcome
      ).toBe('completed');

      expect(f.rpc).toHaveBeenCalledTimes(1);

      expect(f.context.reconcileConfirmed)
        .toHaveBeenCalledTimes(2);
    } finally {
      f.repository.close();
    }
  });

  test('retains confirmation if reconciliation is interrupted by logout', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      const worker = f.worker();

      await worker.processNext();

      f.context.reconcileConfirmed.mockImplementation(
        async () => {
          f.context.isCurrent.mockReturnValue(false);
          return false;
        }
      );

      expect(
        (await worker.processNext()).outcome
      ).toBe('inactive');

      expect((await f.get()).status).toBe('confirmed');
      expect(f.rpc).toHaveBeenCalledTimes(1);
    } finally {
      f.repository.close();
    }
  });

  test('does not acknowledge unsuccessful reconciliation', async () => {
    const f = await setup();

    try {
      await f.repository.enqueue(draft());

      const worker = f.worker();

      await worker.processNext();

      f.context.reconcileConfirmed.mockResolvedValue(false);

      await worker.processNext();

      const saved = await f.get();

      expect(saved.status).toBe('confirmed');
      expect(saved.reconciliationAttempts).toBe(1);

      expect(f.rpc).toHaveBeenCalledTimes(1);
    } finally {
      f.repository.close();
    }
  });
});

describe('BUG-397: sanitized manual product conflict reasons', () => {
  function manualDraft() {
    return createInventoryOutboxDraft(scope, {
      confirmed: false, workflow: 'create_normalized_manual_stock',
      request: { p_household_id: HOUSEHOLD, p_operation_id: operationId(),
        p_payload: { name: 'Fictional pepper', ean: '', locationId: 'loc-' + operationId(2),
          freezerLayoutId: null, freezerBoxId: null,
          stockUnit: 'pieces', packSize: null, packUnit: null, closed: 1, opened: 0,
          openedRemaining: null, remainingEstimated: false, min: 0, expiry: '' } }
    }, NOW);
  }

  test.each([
    ['Product name or barcode already exists', 'MANUAL_STOCK_DUPLICATE'],
    ['Selected location changed', 'MANUAL_STOCK_LOCATION_CHANGED'],
    ['Selected box is not in this freezer', 'MANUAL_STOCK_FREEZER_BOX_CHANGED'],
    ['Ambiguous freezer location', 'MANUAL_STOCK_FREEZER_AMBIGUOUS'],
    ['Product name or barcode already exists: private name', 'CONFLICT'],
    ['Unknown conflicting record', 'CONFLICT']
  ])('persists only allowlisted reason for %s', async (message, code) => {
    const f = await setup();
    try {
      const original = manualDraft();
      await f.repository.enqueue(original);
      f.rpc.mockResolvedValueOnce({ data: null, error: {
        code: 'PT409', message, details: 'private fictional data', hint: 'private hint'
      } });
      expect((await f.worker().processNext()).outcome).toBe('conflict');
      const saved = await f.get();
      expect(saved.failure).toEqual({ kind: 'conflict', code });
      expect(saved.payload).toEqual(original.payload);
      expect(saved.operationId).toBe(original.operationId);
      expect(saved.receipt).toBeNull();
      expect(saved.revision).toBe(2);
      expect(saved.attempts).toBe(1);
      expect(JSON.stringify(saved)).not.toContain('private fictional data');
      expect(JSON.stringify(saved)).not.toContain('private hint');
      expect(f.rpc).toHaveBeenCalledExactlyOnceWith(original.payload.rpc, original.payload.request);
      expect((await f.worker().processNext()).outcome).toBe('conflict');
      expect(f.rpc).toHaveBeenCalledTimes(1);
    } finally { f.repository.close(); }
  });

  test('does not specialize a later manual conflict after an uncertain response', async () => {
    const f = await setup();
    try {
      const original = manualDraft();
      await f.repository.enqueue(original);
      f.rpc.mockRejectedValueOnce(new TypeError('Network response lost'));
      expect((await f.worker().processNext()).outcome).toBe('retry_wait');
      f.advance(1000);
      f.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'Product name or barcode already exists' } });
      expect((await f.worker().processNext()).outcome).toBe('conflict');
      const saved = await f.get();
      expect(saved.failure).toEqual({ kind: 'conflict', code: 'CONFLICT' });
      expect(saved.payload).toEqual(original.payload);
      expect(saved.attempts).toBe(2);
      expect(f.rpc).toHaveBeenCalledTimes(2);
    } finally { f.repository.close(); }
  });

  test.each([
    [false, '23505'],
    [true, 'PT409']
  ])('does not specialize mismatched RPC or SQL code', async (otherRpc, code) => {
    const f = await setup();
    try {
      const original = otherRpc ? draft() : manualDraft();
      await f.repository.enqueue(original);
      f.rpc.mockResolvedValueOnce({ data: null, error: { code, message: 'Product name or barcode already exists' } });
      expect((await f.worker().processNext()).outcome).toBe('conflict');
      expect((await f.get()).failure).toEqual({ kind: 'conflict', code: 'CONFLICT' });
    } finally { f.repository.close(); }
  });
});

describe('BUG-414: exact recipe conflict reasons and uncertain delivery',()=>{
  function recipeDraft(number=1){
    const id=operationId(41);
    return createInventoryOutboxDraft(scope,{confirmed:false,workflow:'mutate_normalized_recipe',
      request:{p_household_id:HOUSEHOLD,p_operation_id:operationId(number),p_payload:{
        id,expected:{id,name:'Fixture soup',portions:0,recipeIngredients:[{name:'Onion',qty:150,unit:'g'}]},
        changes:{recipeIngredients:[{name:'Onion',qty:1,unit:'Stk'}]}
      }}},NOW);
  }
  test.each([
    ['Recipe already exists','RECIPE_ALREADY_EXISTS'],
    ['Recipe changed; reopen the recipe','RECIPE_CHANGED'],
    ['Linked shopping requires recalculation; refresh the app','RECIPE_SHOPPING_RECALCULATE'],
    ['Shopping calculation changed; refresh recipe and stock','RECIPE_SHOPPING_CHANGED'],
    ['Linked ingredient changed','RECIPE_SHOPPING_CHANGED'],
    ['Recipe shopping target changed','RECIPE_SHOPPING_TARGET_CHANGED'],
    ['Recipe has stored portions or plan references','RECIPE_IN_USE'],
    ['Recipe changed; reopen the recipe: secret name','CONFLICT']
  ])('persists only allowlisted rejection %s and keeps all queued operations',async(message,code)=>{
    const f=await setup();
    try{
      const original=recipeDraft(),tail=recipeDraft(2);
      await f.repository.enqueue(original);
      await f.repository.enqueue(tail);
      f.rpc.mockResolvedValueOnce({data:null,error:{code:'PT409',message,details:'secret server details',hint:'private hint'}});
      expect((await f.worker().processNext()).outcome).toBe('conflict');
      const saved=await f.get();
      expect(saved.failure).toEqual({kind:'conflict',code});
      expect(saved.payload).toEqual(original.payload);
      expect(saved.receipt).toBeNull();
      expect(JSON.stringify(saved)).not.toContain('secret server details');
      expect(JSON.stringify(saved)).not.toContain('private hint');
      expect((await f.worker().processNext()).outcome).toBe('conflict');
      expect(f.rpc).toHaveBeenCalledOnce();
      const queued=await f.repository.get(scope,tail.operationId);
      expect(queued.payload).toEqual(tail.payload);
      expect(queued.attempts).toBe(0);
    }finally{f.repository.close();}
  });

  test('later 409 after uncertain response never becomes a definite auto-replay or discard',async()=>{
    const f=await setup();
    try{
      const original=recipeDraft();
      await f.repository.enqueue(original);
      f.rpc.mockRejectedValueOnce(new TypeError('Network response lost'));
      expect((await f.worker().processNext()).outcome).toBe('retry_wait');
      f.advance(1000);
      f.rpc.mockResolvedValueOnce({data:null,error:{code:'PT409',message:'Recipe changed; reopen the recipe'}});
      expect((await f.worker().processNext()).outcome).toBe('conflict');
      const saved=await f.get();
      expect(saved.failure).toEqual({kind:'conflict',code:'RECIPE_UNCERTAIN_CONFLICT'});
      expect(saved.payload).toEqual(original.payload);
      expect(saved.attempts).toBe(2);
      expect((await f.worker().processNext()).outcome).toBe('conflict');
      expect(f.rpc).toHaveBeenCalledTimes(2);
    }finally{f.repository.close();}
  });

  test('gateway-only 409 does not claim definite recipe rejection',async()=>{
    const f=await setup();
    try{
      await f.repository.enqueue(recipeDraft());
      f.rpc.mockResolvedValueOnce({data:null,status:409,error:{message:'Recipe changed; reopen the recipe'}});
      expect((await f.worker().processNext()).outcome).toBe('conflict');
      expect((await f.get()).failure).toEqual({kind:'conflict',code:'RECIPE_UNCERTAIN_CONFLICT'});
    }finally{f.repository.close();}
  });
});
