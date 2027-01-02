import {
  afterAll,
  beforeAll,
  describe,
  expect,
  test,
  vi
} from 'vitest';

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';

import { IDBFactory } from 'fake-indexeddb';

import {
  openOutboxRepository
} from '../../src/services/outbox/outboxRepository.js';

import {
  createOutboxScope
} from '../../src/services/outbox/operationContract.js';

const { createClient } = vi.hoisted(
  () => ({ createClient: vi.fn() })
);

vi.mock('@supabase/supabase-js', () => ({
  createClient
}));

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const URL = 'https://fictional.example';

const household = {
  id: HOUSEHOLD,
  name: 'Fictional household',
  join_code: 'FICTIONAL'
};

const scope = createOutboxScope(
  URL, USER, HOUSEHOLD
);

let App;
let rows;

const directUpsert = vi.fn(() => {
  throw new Error('Legacy direct write must not run');
});

const directDelete = vi.fn(() => {
  throw new Error('Legacy direct deletion must not run');
});

const pinnedRpc = vi.fn();

function queryFor(table) {
  let cursor = null;
  let limit = 500;

  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),

    limit: vi.fn(value => {
      limit = value;
      return query;
    }),

    gt: vi.fn((_key, value) => {
      cursor = value;
      return query;
    }),

    order: vi.fn(async () => ({
      data: rows
        .filter(row => cursor === null || row.id > cursor)
        .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
        .slice(0, limit),
      error: null
    })),

    maybeSingle: vi.fn(async () => ({
      data: table === 'household_members'
        ? {
            household_id: HOUSEHOLD,
            user_id: USER,
            households: household
          }
        : null,
      error: null
    })),

    upsert: directUpsert,
    delete: directDelete
  };

  return query;
}

const channel = {
  on: vi.fn(() => channel),
  subscribe: vi.fn(callback => {
    callback('SUBSCRIBED');
    return channel;
  })
};

const mainClient = {
  auth: {
    getSession: vi.fn(async () => ({
      data: {
        session: {
          user: {
            id: USER,
            email: 'fictional@example.invalid'
          },
          access_token: 'fictional-owner-token'
        }
      },
      error: null
    })),

    getUser: vi.fn(async () => ({
      data: { user: { id: USER } },
      error: null
    })),

    onAuthStateChange: vi.fn(() => ({
      data: {
        subscription: { unsubscribe: vi.fn() }
      }
    }))
  },

  from: vi.fn(queryFor),
  rpc: vi.fn(),
  channel: vi.fn(() => channel),
  removeChannel: vi.fn(),

  storage: {
    from: vi.fn(() => ({
      createSignedUrls: vi.fn(async () => ({
        data: [],
        error: null
      }))
    }))
  }
};

const pinnedClient = {
  from: vi.fn(queryFor),
  rpc: pinnedRpc
};

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', URL);
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fictional-key');
  vi.stubEnv('VITE_OUTBOX_ENABLED', 'true');

  createClient.mockImplementation(
    (_url, _key, options) =>
      options?.accessToken ? pinnedClient : mainClient
  );

  ({ default: App } = await import('../../src/App.jsx'));
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe('DB-02: Application outbox wiring', () => {
  test('persists a shopping mutation before dispatch and retains a failed write', async () => {
    const factory = new IDBFactory();

    const online = vi.spyOn(
      navigator,
      'onLine',
      'get'
    ).mockReturnValue(true);

    vi.stubGlobal('indexedDB', factory);

    const originalLocks = Object.getOwnPropertyDescriptor(
      navigator,
      'locks'
    );

    const held = new Set();

    Object.defineProperty(navigator, 'locks', {
      configurable: true,

      value: {
        request: async (name, _options, callback) => {
          if (held.has(name)) return callback(null);

          held.add(name);

          try {
            return await callback({ name });
          } finally {
            held.delete(name);
          }
        }
      }
    });

    rows = [{
      id: 'cat-a',
      kind: 'cat',
      seq: 1,
      data: {
        id: 'cat-a',
        name: 'Fictional pantry'
      }
    }];

    const observer = await openOutboxRepository({
      factory
    });

    try {
      pinnedRpc.mockImplementation(
        async (name, request) => {
          expect(name).toBe('apply_household_mutation');

          const saved = await observer.get(
            scope,
            request.p_operation_id
          );

          expect(saved.status).toBe('processing');
          expect(saved.payload.request).toEqual(request);

          const changes = request.p_payload.changes;

          for (const change of changes) {
            rows.push({
              id: change.id,
              kind: change.kind,
              seq: rows.length + 1,
              data: change.next
            });
          }

          return {
            data: {
              action: name,
              replayed: false,
              records: changes.map(
                ({ id, kind }) => ({ id, kind })
              )
            },

            error: null
          };
        }
      );

      const rendered = render(<App />);

      // Startup includes asynchronous authentication,
      // cloud pagination and IndexedDB recovery.
      // Allow sufficient time under parallel test load.
      await waitFor(() => {
        expect(
          screen.queryByText('Synchronisiert')
        ).not.toBeNull();

        const fieldset =
          rendered.container.querySelector('fieldset');

        expect(fieldset).not.toBeNull();
        expect(fieldset.disabled).toBe(false);

        expect(screen.getByRole('button', {
          name: 'Einkaufsliste',
          exact: true
        }).disabled).toBe(false);
      }, {
        timeout: 15000
      });

      const placeholder = 'Produkt hinzuf\u00fcgen\u2026';

      // Startup recovery temporarily disables navigation.
      // Wait until navigation is available and verify that
      // the requested view has actually been rendered.
      const navigation = screen.getByRole('button', {
        name: 'Einkaufsliste',
        exact: true
      });

      await waitFor(() => {
        expect(navigation.disabled).toBe(false);
      }, {
        timeout: 10000
      });

      fireEvent.click(navigation);

      // Verify navigation before querying the target view.
      // A disabled or ignored click must fail here rather
      // than produce a misleading missing-input timeout.
      expect(navigation.classList.contains('active'))
        .toBe(true);

      const input = await screen.findByPlaceholderText(
        placeholder,
        {},
        { timeout: 10000 }
      );

      fireEvent.change(input, {
        target: { value: 'Fictional beans' }
      });

      fireEvent.submit(input.closest('form'));

      await waitFor(async () => {
        const saved = await observer.list(scope);

        expect(saved).toHaveLength(1);
        expect(saved[0].status).toBe('completed');
      });

      await waitFor(() => {
        expect(input.value).toBe('');
        expect(
          rendered.container.querySelector('fieldset').disabled
        ).toBe(false);
      });

      expect(screen.getByText('Fictional beans'))
        .toBeTruthy();

      expect(pinnedRpc).toHaveBeenCalledTimes(1);

      expect(mainClient.auth.getUser)
        .toHaveBeenCalledWith('fictional-owner-token');

      // Now simulate a failed network write.
      pinnedRpc.mockImplementationOnce(async () => {
        online.mockReturnValue(false);

        throw new TypeError(
          'Fictional network interruption'
        );
      });

      fireEvent.change(input, {
        target: { value: 'Fictional apples' }
      });

      fireEvent.submit(input.closest('form'));

      await waitFor(async () => {
        const saved = await observer.list(scope);

        expect(saved).toHaveLength(2);
        expect(saved[1].status).toBe('retry_wait');

        expect(
          saved[1].payload.request
            .p_payload.changes[0].next.name
        ).toBe('Fictional apples');
      });

      await waitFor(() => {
        expect(
          rendered.container.querySelector('fieldset').disabled
        ).toBe(true);
      });

      expect(input.value).toBe('Fictional apples');

      expect(screen.queryByText('Fictional apples'))
        .toBeNull();

      expect(mainClient.rpc).not.toHaveBeenCalled();
      expect(directUpsert).not.toHaveBeenCalled();
      expect(directDelete).not.toHaveBeenCalled();

      const beforeRestart = await observer.list(scope);
      const pending = beforeRestart[1];

      expect(pending.status).toBe('retry_wait');

      rendered.unmount();

      // Remount the application without clearing IndexedDB.
      // No callback or form closure survives this remount.
      const reopened = render(<App />);

      try {
        const recovery = await screen.findByRole(
          'region', { name: 'Synchronisierung' }, { timeout: 15000 }
        );

        expect(within(recovery).getByText('1 ausstehender Vorgang')).toBeTruthy();
        expect(within(recovery).getByRole('button', { name: 'Jetzt synchronisieren' })).toBeTruthy();
        expect(within(recovery).getByText('Einkaufsliste bearbeiten', { exact: true })).toBeTruthy();
        expect(within(recovery).getAllByText('Wartet auf Wiederholung').length).toBeGreaterThan(0);

        expect(
          (await observer.get(
            scope,
            pending.operationId
          )).status
        ).toBe('retry_wait');

        expect(pinnedRpc).toHaveBeenCalledTimes(2);

        online.mockReturnValue(true);
        window.dispatchEvent(new Event('online'));

        await waitFor(async () => {
          const saved = await observer.get(
            scope,
            pending.operationId
          );

          expect(saved.status).toBe('completed');
          expect(saved.operationId).toBe(pending.operationId);
          expect(saved.payload).toEqual(pending.payload);
        }, {
          timeout: 15000
        });

        expect(pinnedRpc).toHaveBeenCalledTimes(3);

        expect(pinnedRpc.mock.calls[2])
          .toEqual(pinnedRpc.mock.calls[1]);

        expect(await observer.list(scope))
          .toHaveLength(2);

        expect(rows.filter(
          row => row.data.name === 'Fictional apples'
        )).toHaveLength(1);

        expect(directUpsert).not.toHaveBeenCalled();
        expect(directDelete).not.toHaveBeenCalled();
      } finally {
        reopened.unmount();
      }
    } finally {
      online.mockRestore();
      observer.close();

      if (originalLocks) {
        Object.defineProperty(
          navigator,
          'locks',
          originalLocks
        );
      } else {
        delete navigator.locks;
      }
    }
  }, 60000);
});
