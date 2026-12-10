import { describe, expect, test, vi } from 'vitest';
import { createWriteCoordinator } from '../../src/features/sync/writeCoordinator.js';

function setup(cloud = true) {
  const ref = current => ({ current });

  const dataRef = ref({
    stock: [
      { id: 'one', qty: 1 },
      { id: 'two', qty: 2 }
    ],
    shopping: []
  });

  const scopeRef = ref({
    userId: 'fictional-user',
    hid: 'fictional-household',
    epoch: 1,
    loadEpoch: 1
  });

  const upsert = vi.fn(async () => ({ error: null }));
  const remove = vi.fn(async () => ({ error: null }));
  const inQuery = vi.fn(ids => remove(ids));
  const eq = vi.fn(() => ({ in: inQuery }));

  const client = {
    from: vi.fn(() => ({
      upsert,
      delete: () => ({ eq })
    }))
  };

  const commit = vi.fn(next => {
    dataRef.current = next;
    return true;
  });

  const deps = {
    supabase: cloud ? client : null,
    dataRef,
    queueRef: ref(Promise.resolve()),
    mutationRef: ref(null),
    retryFormsRef: ref(new Map()),
    pendingAdjustmentRef: ref(null),
    adjustmentReadRef: ref(null),
    fileActionRef: ref(null),
    processingRef: ref(false),
    logoutPendingRef: ref(false),
    setMutationBusy: vi.fn(),
    setAdjustmentPending: vi.fn(),
    setMessage: vi.fn(),
    captureScope: () => scopeRef.current,
    isCurrentScope: scope => scope === scopeRef.current,
    commit,
    normalize: data => data,
    syncAutoShopping: vi.fn(),
    KINDS: { stock: 'stock', shopping: 'shopping' },
    KEY_BY_KIND: { stock: 'stock', shopping: 'shopping' },
    CLIENT_ID: 'fictional-client'
  };

  return {
    ...deps,
    scopeRef,
    upsert,
    remove,
    eq,
    coordinator: createWriteCoordinator(deps)
  };
}

describe('ARCH-06: Write coordination', () => {
  test('a failed local commit does not acknowledge the mutation', () => {
    const f = setup(false);
    const before = structuredClone(f.dataRef.current);
    const onSuccess = vi.fn();

    f.commit.mockReturnValueOnce(false);

    const result = f.coordinator.update(
      data => { data.stock[0].qty = 8; },
      onSuccess
    );

    expect(result).toBe(false);
    expect(f.dataRef.current).toEqual(before);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(f.upsert).not.toHaveBeenCalled();
  });

  test('a partial write retries only the unconfirmed deletion', async () => {
    const f = setup();
    const onSuccess = vi.fn();

    const mutate = data => {
      data.stock[0].qty = 7;
      data.stock = data.stock.filter(item => item.id !== 'two');
    };

    const retry = f.coordinator.formRetry('edit-test', {
      qty: 7
    });

    f.remove.mockResolvedValueOnce({
      error: { message: 'Fictional deletion failure' }
    });

    expect(await f.coordinator.update(
      mutate, onSuccess, retry
    )).toBe(false);

    expect(f.upsert).toHaveBeenCalledTimes(1);
    expect(f.remove).toHaveBeenCalledTimes(1);
    expect(f.dataRef.current.stock).toEqual([
      { id: 'one', qty: 7 },
      { id: 'two', qty: 2 }
    ]);
    expect(onSuccess).not.toHaveBeenCalled();

    expect(await f.coordinator.update(
      mutate, onSuccess, retry
    )).toBe(true);

    expect(f.upsert).toHaveBeenCalledTimes(1);
    expect(f.remove).toHaveBeenCalledTimes(2);
    expect(f.eq).toHaveBeenCalledWith(
      'household_id',
      'fictional-household'
    );
    expect(f.dataRef.current.stock).toEqual([
      { id: 'one', qty: 7 }
    ]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(f.retryFormsRef.current.size).toBe(0);
  });

  test('a conflicting remote change prevents an unsafe retry', async () => {
    const f = setup();
    const onSuccess = vi.fn();
    const mutate = data => { data.stock[0].qty = 7; };
    const retry = f.coordinator.formRetry('edit-test', {
      qty: 7
    });

    f.upsert.mockResolvedValueOnce({
      error: { message: 'Fictional network failure' }
    });

    expect(await f.coordinator.update(
      mutate, onSuccess, retry
    )).toBe(false);

    f.dataRef.current = {
      ...f.dataRef.current,
      stock: [
        { id: 'one', qty: 99 },
        { id: 'two', qty: 2 }
      ]
    };

    expect(await f.coordinator.update(
      mutate, onSuccess, retry
    )).toBe(false);

    expect(f.upsert).toHaveBeenCalledTimes(1);
    expect(f.dataRef.current.stock[0].qty).toBe(99);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  test('a stale write response cannot commit or release a newer operation', async () => {
    const f = setup();
    const onSuccess = vi.fn();

    let resolveWrite;

    f.upsert.mockImplementationOnce(() => new Promise(resolve => {
      resolveWrite = resolve;
    }));

    const pending = f.coordinator.update(
      data => { data.stock[0].qty = 7; },
      onSuccess
    );

    await vi.waitFor(() => {
      expect(resolveWrite).toBeTypeOf('function');
    });

    const newData = {
      stock: [{ id: 'other', qty: 42 }],
      shopping: []
    };

    const newToken = Symbol('new-operation');

    f.scopeRef.current = {
      userId: 'other-fictional-user',
      hid: 'other-fictional-household',
      epoch: 2,
      loadEpoch: 2
    };

    f.dataRef.current = newData;
    f.queueRef.current = Promise.resolve();
    f.mutationRef.current = newToken;
    f.retryFormsRef.current = new Map();

    f.setMutationBusy.mockClear();

    resolveWrite({ error: null });

    expect(await pending).toBe(false);
    expect(f.dataRef.current).toEqual(newData);
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.mutationRef.current).toBe(newToken);
    expect(f.setMutationBusy).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
