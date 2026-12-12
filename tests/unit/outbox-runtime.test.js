import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest';

import {
  IDBFactory
} from 'fake-indexeddb';

import {
  fromRows
} from '../../src/domain/householdData.js';

import {
  createOutboxScope
} from '../../src/services/outbox/operationContract.js';

import {
  openOutboxRepository
} from '../../src/services/outbox/outboxRepository.js';

import {
  createPinnedClient,
  createOutboxRuntime
} from '../../src/services/outbox/outboxRuntime.js';

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const OPERATION = '00000000-0000-4000-8000-000000000003';
const OTHER_USER = '00000000-0000-4000-8000-000000000004';

const NOW = 1797000000000;
const TOKEN = 'fictional-owner-token';
const OTHER_TOKEN = 'fictional-other-token';

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

function fixtureRows(name = 'Fictional pantry') {
  return [{
    id: 'cat-a',
    kind: 'cat',
    data: {
      id: 'cat-a',
      name
    }
  }];
}

function session(userId = USER, token = TOKEN) {
  return {
    data: {
      session: {
        user: { id: userId },
        access_token: token
      }
    },
    error: null
  };
}

function receipt() {
  return {
    data: {
      action: 'apply_household_mutation',
      replayed: false,
      records: [
        { id: 'cat-a', kind: 'cat' }
      ]
    },
    error: null
  };
}

describe('DB-02: Fixed-token client', () => {
  test('does not adopt a different active session', async () => {
    const clientFactory = vi.fn(() => ({}));

    let activeToken = TOKEN;

    createPinnedClient(
      scope.projectScope,
      'fictional-public-key',
      activeToken,
      clientFactory
    );

    const options = clientFactory.mock.calls[0][2];

    activeToken = OTHER_TOKEN;

    expect(await options.accessToken()).toBe(TOKEN);
    expect(await options.accessToken()).not.toBe(activeToken);

    expect(options.auth).toEqual({
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    });
  });

  test('rejects missing credentials', () => {
    expect(() => createPinnedClient(
      scope.projectScope,
      'fictional-public-key',
      ''
    )).toThrow('Access token required');
  });
});

describe('DB-02: Authenticated outbox runtime', () => {
  let repository;
  let dependencies;
  let runtime;
  let auth;
  let client;
  let membership;
  let revision;
  let rows;
  let view;

  beforeEach(async () => {
    repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    rows = fixtureRows();
    view = fromRows(structuredClone(rows));
    revision = 1;

    auth = {
      getSession: vi.fn(async () => session()),
      getUser: vi.fn(async () => ({
        data: { user: { id: USER } },
        error: null
      }))
    };

    membership = vi.fn(async () => ({
      data: {
        household_id: HOUSEHOLD,
        user_id: USER
      },
      error: null
    }));

    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      maybeSingle: membership
    };

    client = {
      from: vi.fn(() => query),
      rpc: vi.fn(async () => receipt())
    };

    dependencies = {
      repository,
      scope,
      publicKey: 'fictional-public-key',
      authClient: { auth },
      isCurrent: vi.fn(() => true),
      getConfirmedRows: () => rows,
      getConfirmedView: () => view,
      getRealtimeRevision: () => revision,
      commitConfirmedRows: vi.fn(() => true),
      clientFactory: vi.fn(() => client),
      loadRows: vi.fn(async () =>
        fixtureRows('Fictional server state')
      ),
      locks: {
        request: async (name, _options, callback) =>
          callback({ name })
      },
      clock: () => NOW,
      random: () => 1
    };

    runtime = createOutboxRuntime(dependencies);
  });

  afterEach(() => {
    repository?.close();
    vi.restoreAllMocks();
  });

  async function enqueue() {
    const draft = runtime.prepareMutation(
      data => {
        data.categories[0].name = 'Fictional local edit';
      },
      OPERATION
    );

    return runtime.accept(draft);
  }

  test('refreshes current cloud data even when the outbox is empty', async () => {
    expect(await runtime.refreshConfirmed()).toEqual({
      outcome: 'refreshed'
    });

    expect(await repository.list(scope)).toEqual([]);

    expect(dependencies.commitConfirmedRows)
      .toHaveBeenCalledExactlyOnceWith(
        fixtureRows('Fictional server state')
      );

    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('does not refresh under another authenticated identity', async () => {
    auth.getSession.mockResolvedValue(
      session(OTHER_USER, OTHER_TOKEN)
    );

    expect(await runtime.refreshConfirmed()).toEqual({
      outcome: 'authorization_required'
    });

    expect(dependencies.loadRows)
      .not.toHaveBeenCalled();

    expect(dependencies.commitConfirmedRows)
      .not.toHaveBeenCalled();
  });

  test('does not refresh while another worker holds the scope lock', async () => {
    const busyRuntime = createOutboxRuntime({
      ...dependencies,
      locks: {
        request: async (_name, _options, callback) =>
          callback(null)
      }
    });

    expect(await busyRuntime.refreshConfirmed()).toEqual({
      outcome: 'worker_busy'
    });

    expect(dependencies.loadRows)
      .not.toHaveBeenCalled();

    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('accepts locally without contacting the server', async () => {
    const result = await enqueue();

    expect(result.outcome).toBe('accepted');
    expect(auth.getSession).not.toHaveBeenCalled();
    expect(client.rpc).not.toHaveBeenCalled();

    expect(await repository.get(scope, OPERATION))
      .toEqual(result.record);
  });

  test('verifies the token and membership before dispatch', async () => {
    await enqueue();

    client.rpc.mockImplementation(async () => {
      expect(auth.getUser).toHaveBeenCalledWith(TOKEN);
      expect(membership).toHaveBeenCalledTimes(1);

      return receipt();
    });

    const result = await runtime.processNext();

    expect(result.outcome).toBe('confirmed');

    expect(client.rpc).toHaveBeenCalledTimes(1);

    const options =
      dependencies.clientFactory.mock.calls[0][2];

    expect(await options.accessToken()).toBe(TOKEN);
  });

  test('DOMAIN-01: an enabled version check parks a committed legacy operation in IndexedDB', async () => {
    await enqueue();
    const original = await repository.get(scope, OPERATION);
    client.rpc.mockImplementation(async (name, args) => {
      expect(auth.getUser).toHaveBeenCalledWith(TOKEN);
      expect(membership).toHaveBeenCalledTimes(1);
      expect(args.p_household_id).toBe(HOUSEHOLD);
      if (name === 'get_household_domain_state') {
        return { data: { householdId: HOUSEHOLD, domainVersion: 2 } };
      }
      if (name === 'get_household_operation_status') {
        expect(args.p_operation_id).toBe(OPERATION);
        expect(args.p_request).toEqual({
          action: original.payload.rpc,
          payload: original.payload.request.p_payload
        });
        return { data: { householdId: HOUSEHOLD, domainVersion: 2, operationId: OPERATION, status: 'committed' } };
      }
      throw new Error('Legacy mutation must not be sent');
    });
    const enabled = createOutboxRuntime({ ...dependencies, domainReconciliationEnabled: true });
    expect((await enabled.processNext()).outcome).toBe('domain_confirmed');
    const saved = await repository.get(scope, OPERATION);
    expect(saved.payload).toEqual(original.payload);
    expect(saved.attempts).toBe(0);
    expect(saved.receipt).toBeNull();
    expect(saved.domainConfirmation.status).toBe('committed');
    expect((await enabled.processNext()).outcome).toBe('domain_confirmed');
    expect(client.rpc).toHaveBeenCalledTimes(2);
    expect(dependencies.loadRows).not.toHaveBeenCalled();
  });

  test('does not execute an operation under another session', async () => {
    await enqueue();

    auth.getSession.mockResolvedValue(
      session(OTHER_USER, OTHER_TOKEN)
    );

    expect((await runtime.processNext()).outcome)
      .toBe('authorization_required');

    expect(client.rpc).not.toHaveBeenCalled();

    expect((await repository.get(scope, OPERATION)).status)
      .toBe('pending');
  });

  test('does not trust an unverified cached user identity', async () => {
    await enqueue();

    auth.getUser.mockResolvedValue({
      data: { user: { id: OTHER_USER } },
      error: null
    });

    expect((await runtime.processNext()).outcome)
      .toBe('authorization_required');

    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('does not dispatch when membership has been revoked', async () => {
    await enqueue();

    membership.mockResolvedValue({
      data: null,
      error: null
    });

    expect((await runtime.processNext()).outcome)
      .toBe('authorization_required');

    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('does not dispatch an expired access token', async () => {
    await enqueue();

    auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { status: 401 }
    });

    expect((await runtime.processNext()).outcome)
      .toBe('authorization_required');

    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('retains pending data if authorization verification fails over the network', async () => {
    await enqueue();

    auth.getUser.mockRejectedValue(
      new TypeError('Fictional network failure')
    );

    await expect(runtime.processNext())
      .rejects.toThrow('network failure');

    expect(client.rpc).not.toHaveBeenCalled();

    expect((await repository.get(scope, OPERATION)).status)
      .toBe('pending');
  });

  test('stops after the scope changes during authorization', async () => {
    await enqueue();

    auth.getUser.mockImplementation(async () => {
      dependencies.isCurrent.mockReturnValue(false);

      return {
        data: { user: { id: USER } },
        error: null
      };
    });

    expect((await runtime.processNext()).outcome)
      .toBe('inactive');

    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('reconciles all authoritative rows without another RPC', async () => {
    await enqueue();

    await runtime.processNext();

    expect((await runtime.processNext()).outcome)
      .toBe('completed');

    expect(dependencies.loadRows)
      .toHaveBeenCalledTimes(1);

    expect(dependencies.commitConfirmedRows)
      .toHaveBeenCalledWith(
        fixtureRows('Fictional server state')
      );

    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  test('repeats a scan invalidated by a Realtime event', async () => {
    await enqueue();

    await runtime.processNext();

    dependencies.loadRows.mockImplementationOnce(
      async () => {
        revision += 1;

        return fixtureRows('Fictional obsolete state');
      }
    );

    expect((await runtime.processNext()).outcome)
      .toBe('completed');

    expect(dependencies.loadRows)
      .toHaveBeenCalledTimes(2);

    expect(dependencies.commitConfirmedRows)
      .toHaveBeenCalledExactlyOnceWith(
        fixtureRows('Fictional server state')
      );

    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  test('does not commit when Realtime is disconnected', async () => {
    await enqueue();

    await runtime.processNext();

    revision = null;

    expect((await runtime.processNext()).outcome)
      .toBe('confirmed');

    expect(dependencies.loadRows).not.toHaveBeenCalled();

    expect(dependencies.commitConfirmedRows)
      .not.toHaveBeenCalled();

    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  test('does not commit RLS-filtered rows after membership revocation', async () => {
    await enqueue();

    await runtime.processNext();

    dependencies.loadRows.mockImplementationOnce(
      async () => {
        membership.mockResolvedValue({
          data: null,
          error: null
        });

        return [];
      }
    );

    expect((await runtime.processNext()).outcome)
      .toBe('confirmed');

    expect(dependencies.commitConfirmedRows)
      .not.toHaveBeenCalled();

    const saved =
      await repository.get(scope, OPERATION);

    expect(saved.status).toBe('confirmed');
    expect(saved.failure.kind).toBe('auth');
    expect(saved.receipt).not.toBeNull();

    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  test('does not commit old household data after a scope change', async () => {
    await enqueue();

    await runtime.processNext();

    dependencies.loadRows.mockImplementationOnce(
      async () => {
        dependencies.isCurrent.mockReturnValue(false);

        return fixtureRows();
      }
    );

    expect((await runtime.processNext()).outcome)
      .toBe('inactive');

    expect(dependencies.commitConfirmedRows)
      .not.toHaveBeenCalled();

    expect((await repository.get(scope, OPERATION)).status)
      .toBe('confirmed');
  });

  test('retains confirmation if all scan attempts are invalidated', async () => {
    await enqueue();

    await runtime.processNext();

    dependencies.loadRows.mockImplementation(
      async () => {
        revision += 1;

        return fixtureRows();
      }
    );

    expect((await runtime.processNext()).outcome)
      .toBe('confirmed');

    expect(dependencies.loadRows)
      .toHaveBeenCalledTimes(3);

    expect(dependencies.commitConfirmedRows)
      .not.toHaveBeenCalled();

    expect(client.rpc).toHaveBeenCalledTimes(1);
  });
});
