import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

const navigationButton = name => within(
  screen.getByRole('navigation', { name: 'Hauptnavigation' })
).getByRole('button', { name, exact: true });

const household = { id: 'test-household', name: 'Fictional household', join_code: 'TEST-CODE' };
const categories = [
  { id: 'cat:schrank-1', name: 'Schrank 1' },
  { id: 'cat:schrank-2', name: 'Schrank 2' },
  { id: 'cat:kuehlschrank', name: 'Kühlschrank' }
];
const stock = { id: 'test-stock', name: 'Test product', location: 'Schrank 1', unit: 'Packungen', closed: 2, opened: 0 };
const inventoryKeys = ['stock', 'freezerMeals', 'freezerLog', 'catalog', 'shopping', 'plan', 'purchases', 'cooks'];
const savedData = () => JSON.parse(
  localStorage.getItem(
    'vorratsmanager:v2:user:test-user:household:test-household'
  )
);
const row = (kind, data) => ({ id: data.id, kind, data });

let App;
let membership;
let rows;
let legacy;
// Reflect successful startup inserts in the fake database; normal mutation mocks
// retain their existing behavior. Startup must now read back confirmed rows.
const itemUpsert = vi.fn(async (inserted, options) => {
  if (options?.ignoreDuplicates) {
    for (const record of inserted) if (!rows.some(r => r.id === record.id)) rows.push(record);
  }
  return { error: null };
});
const legacyUpsert = vi.fn(async () => ({ error: null }));

const itemDelete = vi.fn(async (_key, ids) => {
  rows = rows.filter(record => !ids.includes(record.id));
  return { error: null };
});
const channel = {
  on: vi.fn(() => channel),
  subscribe: vi.fn(callback => { callback?.('SUBSCRIBED'); return channel; })
};
const signedUrls = vi.fn(async () => ({ data: [], error: null }));
const removeFiles = vi.fn(async () => ({ error: null }));
function pageFromRows(cursor, limit, order) {
  const data = rows.map((r, i) => ({ ...r, seq: r.seq ?? i + 1 }));
  if (order === 'id') data.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { data: data.filter(r => cursor === null || r.id > cursor).slice(0, Math.min(limit, 1000)), error: null };
}
const pageRead = vi.fn(async (cursor, limit, order) => pageFromRows(cursor, limit, order));
const client = {
  storage: { from: vi.fn(() => ({ createSignedUrls: signedUrls, remove: removeFiles })) },
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { user: { id: 'test-user', email: 'user@example.invalid' } } } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signOut: vi.fn(async () => ({ error: null }))
  },
  rpc: vi.fn(async name => ({ data: name === 'get_household_invitation'
    ? { role: 'owner', code: household.join_code, revision: '00000000-0000-4000-8000-000000000001' } : household.id, error: null })),
  from: vi.fn(table => {
    let cursor = null;
    let limit = 1000;
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      limit: vi.fn(n => { limit = n; return query; }),
      gt: vi.fn((_key, value) => { cursor = value; return query; }),
      order: vi.fn(order => pageRead(cursor, limit, order)),
      in: vi.fn(async (_key, ids) => {
        const data = rows.filter(r => ids.includes(r.id));
        return { data, count: data.length, error: null };
      }),
      maybeSingle: vi.fn(async () => ({
        data: table === 'household_members' ? membership : legacy,
        error: null
      })),
      single: vi.fn(async () => ({ data: household, error: null })),
      delete: () => ({
        eq: () => ({ in: itemDelete })
      }),
      upsert: table === 'household_items' ? itemUpsert : legacyUpsert
    };
    return query;
  }),
  channel: vi.fn(() => channel),
  removeChannel: vi.fn()
};

// Clear queued one-shot responses as well as call history. A test that
// exits before consuming its scripted response must not affect the next test.
const scriptedMocks = [
  pageRead, itemUpsert, signedUrls, channel.subscribe,
  client.from, client.rpc, client.auth.signOut
].map(mock => [mock, mock.getMockImplementation()]);

function registerFixtureHooks() {
  beforeAll(async () => {
    // Use only an in-memory client. Never connect to a real Supabase project.
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.invalid');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fictional-test-key');
    createClient.mockReturnValue(client);
    ({ default: App } = await import('../../src/App.jsx'));
  });

  afterAll(() => vi.unstubAllEnvs());

  beforeEach(() => {
    vi.clearAllMocks();
    for (const [mock, implementation] of scriptedMocks) {
      mock.mockReset();
      mock.mockImplementation(implementation);
    }
    membership = null;
    rows = [];
    legacy = { data: {} };
    delete window.__vorratsChannel;
  });

  afterEach(() => {
    delete window.__vorratsChannel;
  });
}

// Flush React effects and immediately resolved mocked startup requests before
// checking the visible outcome. Do not use this to resolve deferred fixtures.
async function mountWithSettledStartup() {
  await act(async () => { render(<App />); });
}

async function createHousehold() {
    await act(async () => {
      render(<App />);
    });

    const button = await screen.findByRole('button', {
      name: 'Haushalt erstellen'
    });

    await waitFor(() => {
      expect(button.disabled).toBe(false);
    });

    await act(async () => {
      fireEvent.click(button);
    });

    await screen.findByText('Synchronisiert', { selector: 'header span' });
  }

export function registerHouseholdCloudInitialization() {
  registerFixtureHooks();

  describe('SEC-01: Cloud household initialization', () => {
    test('a new household persists only default categories', async () => {
      await createHousehold();

      expect(client.rpc).toHaveBeenCalledWith('create_household', expect.any(Object));
      expect(itemUpsert).toHaveBeenCalledTimes(1);
      const [inserted, options] = itemUpsert.mock.calls[0];
      expect(inserted).toHaveLength(3);
      expect(inserted.map(record => record.kind)).toEqual(['cat', 'cat', 'cat']);
      expect(inserted.map(record => record.data)).toEqual(categories);
      expect(inserted.every(record => record.household_id === household.id)).toBe(true);
      expect(options).toEqual({ onConflict: 'household_id,id', ignoreDuplicates: true });
      for (const key of inventoryKeys) expect(savedData()[key].length, key).toBe(0);
    });

    test('existing household records are loaded without reseeding', async () => {
      membership = { household_id: household.id, households: household };
      rows = [...categories.map(category => row('cat', category)), row('stock', stock)];

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      await waitFor(() => expect(savedData().stock).toHaveLength(1));

      expect(savedData().stock[0]).toMatchObject(stock);
      expect(savedData().categories).toEqual(categories);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
    });

    test('legacy household data is preserved during migration', async () => {
      membership = { household_id: household.id, households: household };
      legacy = { data: { stock: [stock], categories } };

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });

      expect(savedData().stock[0]).toMatchObject(stock);
      expect(itemUpsert).toHaveBeenCalledTimes(1);
      const [inserted] = itemUpsert.mock.calls[0];
      expect(inserted).toHaveLength(4);
      expect(inserted.find(record => record.kind === 'stock').data).toMatchObject(stock);
      expect(legacyUpsert).toHaveBeenCalledWith({
        household_id: household.id,
        data: { ...legacy.data, migrated: true }
      });
    });

    test('household setup and invitation labels are generic', async () => {
      await act(async () => {
        render(<App />);
      });

      const button = await screen.findByRole('button', {
        name: 'Haushalt erstellen'
      });

      await waitFor(() => {
        expect(button.disabled).toBe(false);
      });

      expect(
        screen.queryByText(/teile den Code mit anderen Haushaltsmitgliedern/i)
      ).not.toBeNull();

      await act(async () => {
        fireEvent.click(button);
      });

      expect(client.rpc).toHaveBeenCalledWith(
        'create_household',
        expect.any(Object)
      );

      await screen.findByText('Synchronisiert', { selector: 'header span' });

      expect(screen.queryByText(household.join_code)).toBeNull();
      fireEvent.click(navigationButton('Einstellungen'));
      expect(screen.queryByText(household.join_code)).toBeNull();
      fireEvent.click(await screen.findByRole('button', { name: 'Einladungscode anzeigen' }));
      expect(screen.getByText(household.join_code)).toBeTruthy();
      fireEvent.click(navigationButton('Übersicht'));
      expect(screen.queryByText(household.join_code)).toBeNull();
      fireEvent.click(navigationButton('Einstellungen'));
      expect(screen.queryByText(household.join_code)).toBeNull();
    });
  });

  describe('SEC-03: Authenticated cache isolation', () => {
    const LEGACY_KEY = 'vorratsmanager-v1';
    const DEMO_KEY = 'vorratsmanager:v2:demo';
    const USER_CACHE_KEY =
      'vorratsmanager:v2:user:test-user:household:test-household';

    const OTHER_USER_CACHE_KEY =
      'vorratsmanager:v2:user:other-user:household:test-household';

    const OTHER_HOUSEHOLD_CACHE_KEY =
      'vorratsmanager:v2:user:test-user:household:other-household';

    test('persists cloud data under the authenticated identity', async () => {
      membership = {
        household_id: household.id,
        households: household
      };

      rows = [
        ...categories.map(category => row('cat', category)),
        row('stock', stock)
      ];

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });

      const cached = JSON.parse(
        localStorage.getItem(USER_CACHE_KEY)
      );

      expect(cached).not.toBeNull();
      expect(cached.stock[0]).toMatchObject(stock);
      expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
      expect(localStorage.getItem(DEMO_KEY)).toBeNull();
    });

    test('preserves legacy cache without assigning it to the current user', async () => {
      const legacyCache = JSON.stringify({
        stock: [{ ...stock, id: 'legacy-stock' }]
      });

      localStorage.setItem(LEGACY_KEY, legacyCache);

      membership = {
        household_id: household.id,
        households: household
      };

      rows = categories.map(category => row('cat', category));

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });

      expect(localStorage.getItem(LEGACY_KEY)).toBe(legacyCache);

      const cached = JSON.parse(
        localStorage.getItem(USER_CACHE_KEY)
      );

      expect(cached.stock).toEqual([]);
    });

    test('does not overwrite caches belonging to other identities', async () => {
      const otherUserCache = JSON.stringify({
        stock: [{ ...stock, id: 'other-user-stock' }]
      });

      const otherHouseholdCache = JSON.stringify({
        stock: [{ ...stock, id: 'other-household-stock' }]
      });

      const demoCache = JSON.stringify({
        stock: [{ ...stock, id: 'demo-stock' }]
      });

      localStorage.setItem(OTHER_USER_CACHE_KEY, otherUserCache);
      localStorage.setItem(OTHER_HOUSEHOLD_CACHE_KEY, otherHouseholdCache);
      localStorage.setItem(DEMO_KEY, demoCache);

      membership = {
        household_id: household.id,
        households: household
      };

      rows = categories.map(category => row('cat', category));

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });

      expect(localStorage.getItem(OTHER_USER_CACHE_KEY))
        .toBe(otherUserCache);

      expect(localStorage.getItem(OTHER_HOUSEHOLD_CACHE_KEY))
        .toBe(otherHouseholdCache);

      expect(localStorage.getItem(DEMO_KEY))
        .toBe(demoCache);

      expect(localStorage.getItem(USER_CACHE_KEY))
        .not.toBeNull();
    });

    test('does not persist private data before household membership is established', async () => {
      membership = null;

      render(<App />);

      await screen.findByRole('button', {
        name: 'Haushalt erstellen'
      });

      expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();
      expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
      expect(localStorage.getItem(DEMO_KEY)).toBeNull();
    });
  });

  describe('SEC-03: Session lifecycle isolation', () => {
    const otherHousehold = {
      id: 'other-household',
      name: 'Other fictional household',
      join_code: 'OTHER-CODE'
    };

    const otherSession = {
      user: {
        id: 'other-user',
        email: 'other@example.invalid'
      }
    };

    const otherCacheKey =
      'vorratsmanager:v2:user:other-user:household:other-household';

    function changeSession(session) {
      const callback =
        client.auth.onAuthStateChange.mock.calls[0][0];

      callback(
        session ? 'SIGNED_IN' : 'SIGNED_OUT',
        session
      );
    }

    test('removes the Realtime subscription when the session ends', async () => {
      membership = {
        household_id: household.id,
        households: household
      };

      rows = categories.map(category => row('cat', category));

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });

      await act(async () => {
        changeSession(null);
      });

      expect(screen.getByRole('heading', {
        name: 'Anmelden'
      })).toBeTruthy();

      expect(client.removeChannel)
        .toHaveBeenCalledWith(channel);

      expect(screen.queryByText(
        `Haushalt: ${household.name}`
      )).toBeNull();
    });

    test('ignores a delayed membership response from a previous user', async () => {
      let resolveMembership;

      const pendingMembership = new Promise(resolve => {
        resolveMembership = resolve;
      });

      const originalFrom = client.from.getMockImplementation();

      client.from.mockImplementationOnce(table => {
        const query = originalFrom(table);

        query.maybeSingle.mockReturnValueOnce(
          pendingMembership
        );

        return query;
      });

      render(<App />);

      await waitFor(() => {
        expect(client.from)
          .toHaveBeenCalledWith('household_members');
      });

      membership = {
        household_id: otherHousehold.id,
        households: otherHousehold
      };

      rows = categories.map(category => row('cat', category));

      await act(async () => {
        changeSession(otherSession);
      });

      await screen.findByText('Synchronisiert', { selector: 'header span' });

      await act(async () => {
        resolveMembership({
          data: {
            household_id: household.id,
            households: household
          },
          error: null
        });
      });

      expect(screen.queryByText(
        `Haushalt: ${household.name}`
      )).toBeNull();

      expect(screen.getByText(
        `Haushalt: ${otherHousehold.name}`
      )).toBeTruthy();
    });

    test('ignores Realtime events from a previous session', async () => {
      membership = {
        household_id: household.id,
        households: household
      };

      rows = categories.map(category => row('cat', category));

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });

      const previousCallback =
        channel.on.mock.calls[0][2];

      membership = {
        household_id: otherHousehold.id,
        households: otherHousehold
      };

      await act(async () => {
        changeSession(otherSession);
      });

      await screen.findByText('Synchronisiert', { selector: 'header span' });

      await act(async () => {
        previousCallback({
          eventType: 'INSERT',
          new: {
            ...row('stock', stock),
            household_id: household.id,
            client: 'previous-session-client'
          }
        });
      });

      const cached = JSON.parse(
        localStorage.getItem(otherCacheKey)
      );

      expect(cached).not.toBeNull();
      expect(cached.stock).toEqual([]);

      expect(screen.getByText(
        `Haushalt: ${otherHousehold.name}`
      )).toBeTruthy();
    });
  });

  describe('SEC-03: Data preservation during synchronization', () => {
    function prepareExistingHousehold() {
      membership = {
        household_id: household.id,
        households: household
      };

      rows = [
        ...categories.map(category => row('cat', category)),
        row('stock', stock)
      ];
    }

    function addShoppingItem(name) {
      fireEvent.click(
        screen.getByText('Einkaufsliste', {
          selector: 'nav span'
        })
      );

      fireEvent.change(
        screen.getByPlaceholderText('Produkt hinzufügen…'),
        { target: { value: name } }
      );

      fireEvent.click(
        screen.getByRole('button', { name: 'Hinzufügen' })
      );
    }

    test('logout preserves existing data without writing empty records', async () => {
      prepareExistingHousehold();

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });

      const before = savedData();

      expect(before.stock[0]).toMatchObject(stock);

      await act(async () => {
        fireEvent.click(screen.getByTitle('Abmelden'));
      });

      expect(client.auth.signOut).toHaveBeenCalledTimes(1);

      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();

      expect(savedData()).toEqual(before);

      expect(screen.getByRole('heading', {
        name: 'Anmelden'
      })).toBeTruthy();
    });

    test('waits for pending synchronization before logout', async () => {
      prepareExistingHousehold();

      let resolveWrite;

      const pendingWrite = new Promise(resolve => {
        resolveWrite = resolve;
      });

      itemUpsert.mockReturnValueOnce(pendingWrite);

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });

      addShoppingItem('Pending test product');

      await waitFor(() => {
        expect(itemUpsert).toHaveBeenCalledTimes(1);
      });

      await act(async () => {
        fireEvent.click(screen.getByTitle('Abmelden'));
      });

      try {
        expect(client.auth.signOut).not.toHaveBeenCalled();
      } finally {
        await act(async () => {
          resolveWrite({ error: null });
        });
      }

      await waitFor(() => {
        expect(client.auth.signOut).toHaveBeenCalledTimes(1);
      });

      expect(savedData().stock[0]).toMatchObject(stock);

      expect(savedData().shopping).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'Pending test product'
          })
        ])
      );
    });

    test('preserves form input and confirmed data after a failed save', async () => {
    prepareExistingHousehold();

    itemUpsert.mockResolvedValueOnce({
      error: {
        message: 'Simulated network failure'
      }
    });

    await mountWithSettledStartup();
    await screen.findByText('Synchronisiert', { selector: 'header span' });

    const before = savedData();

    addShoppingItem('Unsynchronized test product');

    await screen.findByText(
      /Fehler bei der Synchronisierung/
    );

    expect(
      screen.getByPlaceholderText('Produkt hinzufügen…').value
    ).toBe('Unsynchronized test product');

    expect(savedData()).toEqual(before);

    expect(
      screen.getByRole('button', { name: 'Hinzufügen' }).disabled
    ).toBe(false);
  });

  test('allows retrying a failed save without entering the data again', async () => {
    prepareExistingHousehold();

    itemUpsert.mockResolvedValueOnce({
      error: {
        message: 'Simulated network failure'
      }
    });

    await mountWithSettledStartup();
    await screen.findByText('Synchronisiert', { selector: 'header span' });

    addShoppingItem('Retry test product');

    await screen.findByText(
      /Fehler bei der Synchronisierung/
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Hinzufügen' })
    );

    await waitFor(() => {
      expect(itemUpsert).toHaveBeenCalledTimes(2);

      expect(
        screen.getByPlaceholderText('Produkt hinzufügen…').value
      ).toBe('');

      expect(
        savedData().shopping.filter(
          item => item.name === 'Retry test product'
        )
      ).toHaveLength(1);
    });

    expect(savedData().stock[0]).toMatchObject(stock);
    expect(itemUpsert.mock.calls[0][0][0].id).toBe(itemUpsert.mock.calls[1][0][0].id);
    });
  });

  describe('SEC-03: Final data safety checks', () => {
    const ownKey = 'vorratsmanager:v2:user:test-user:household:test-household';
    function existing() {
      membership = { household_id: household.id, households: household };
      rows = [...categories.map(category => row('cat', category)), row('stock', stock)];
    }

    test('keeps a verified cache intact if the cloud load fails', async () => {
      existing();
      const cached = JSON.stringify({ stock: [stock], categories });
      localStorage.setItem(ownKey, cached);
      const originalFrom = client.from.getMockImplementation();
      client.from.mockImplementationOnce(table => originalFrom(table));
      client.from.mockImplementationOnce(table => {
        const query = originalFrom(table);
        query.order.mockResolvedValueOnce({ data: null, error: { message: 'Simulated load failure' } });
        return query;
      });
      render(<App />);
      await screen.findByText(/Fehler beim Laden:/);
      expect(localStorage.getItem(ownKey)).toBe(cached);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Einkaufsliste', { selector: 'nav span' }));
      const input = screen.getByPlaceholderText('Produkt hinzufügen…');
      expect(input.matches(':disabled')).toBe(true);
    });

    test('does not load a private cache without verified membership', async () => {
      localStorage.setItem(ownKey, JSON.stringify({ stock: [stock], categories }));
      membership = null;
      render(<App />);
      await screen.findByRole('button', { name: 'Haushalt erstellen' });
      expect(client.from).not.toHaveBeenCalledWith('household_items');
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(savedData().stock[0]).toMatchObject(stock);
      fireEvent.click(screen.getByText('Vorrat', { selector: 'nav span' }));
      expect(screen.queryByText(stock.name)).toBeNull();
    });

    test('preserves pantry form values when a save fails', async () => {
      existing();
      client.rpc.mockResolvedValueOnce({ error: { message: 'Simulated write failure' } });
      client.rpc.mockImplementationOnce(async (_action, request) => {
        const created = request.p_payload.stock;
        const movement = { id: 'workflow:' + request.p_operation_id + ':1', ts: new Date().toISOString(),
          scope: 'stock', type: 'in', qty: created.closed + created.opened, count: 1,
          name: created.name, unit: created.unit, location: created.location, note: 'Neues Produkt', by: 'test-user' };
        rows.push(row('stock', created), row('log', movement));
        return { data: { action: 'create_stock', records: [{ id: created.id, kind: 'stock' }, { id: movement.id, kind: 'log' }],
          used: [], missing: [], replayed: false }, error: null };
      });
      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      const before = savedData();
      fireEvent.click(screen.getByText('Vorrat', { selector: 'nav span' }));
      // Open the existing manual-entry form without invoking the camera.
      fireEvent.click(screen.getByRole('button', { name: 'Barcode scannen', exact: true }));
      const scanner = screen.getByRole('dialog', { name: 'Barcode scannen' });
      fireEvent.click(scanner.querySelector('button'));
      fireEvent.change(screen.getByPlaceholderText('z. B. Basmatireis'), { target: { value: 'Pending pantry item' } });
      fireEvent.change(screen.getByLabelText('Geschlossene Packungen'), { target: { value: '5' } });
      const form = screen.getByPlaceholderText('z. B. Basmatireis').closest('form');
      await act(async () => { fireEvent.submit(form); });
      await screen.findByText(/Bestandsänderung nicht bestätigt/);
      expect(screen.getByPlaceholderText('z. B. Basmatireis').value).toBe('Pending pantry item');
      expect(screen.getByLabelText('Geschlossene Packungen').value).toBe('5');
      expect(savedData()).toEqual(before);
      const retry = await screen.findByRole('button', { name: 'Bestandsänderung erneut versuchen' });
      await act(async () => { fireEvent.click(retry); });
      await waitFor(() => expect(savedData().stock.find(x => x.name === 'Pending pantry item')?.closed).toBe(5));
      expect(client.rpc).toHaveBeenCalledTimes(2);
      expect(client.rpc.mock.calls[0]).toEqual(client.rpc.mock.calls[1]);
      expect(client.rpc.mock.calls[0][0]).toBe('create_stock');
      expect(savedData().stock.filter(x => x.name === 'Pending pantry item')).toHaveLength(1);
      expect(savedData().stock.find(x => x.id === stock.id)).toMatchObject(stock);
    });

    test('ignores a delayed signed URL from the previous account', async () => {
      existing();
      const path = household.id + '/recipes/fictional.png';
      const meal = { id: 'test-meal', name: 'Fictional meal', date: '2026-01-01', portions: 2, location: 'Großer Gefrierschrank', photoPath: path };
      rows.push(row('meal', meal));
      let complete;
      signedUrls.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
      signedUrls.mockResolvedValueOnce({ data: [{ path, signedUrl: 'https://example.invalid/new.png' }], error: null });
      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      await waitFor(() => expect(signedUrls).toHaveBeenCalledTimes(1));
      const authCallback = client.auth.onAuthStateChange.mock.calls[0][0];
      // The second user is also a member of this household.
      await act(async () => authCallback('SIGNED_IN', { user: { id: 'other-user', email: 'other@example.invalid' } }));
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      await waitFor(() => expect(signedUrls).toHaveBeenCalledTimes(2));
      fireEvent.click(screen.getByText('Gefrierschrank', { selector: 'nav span' }));
      await waitFor(() => expect(document.querySelector('img[src="https://example.invalid/new.png"]')).not.toBeNull());
      await act(async () => complete({ data: [{ path, signedUrl: 'https://example.invalid/old.png' }], error: null }));
      expect(document.querySelector('img[src="https://example.invalid/old.png"]')).toBeNull();
      expect(document.querySelector('img[src="https://example.invalid/new.png"]')).not.toBeNull();
    });

    test('a cache write failure cannot erase confirmed server data', async () => {
      existing();
      const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage unavailable'); });
      try {
        render(<App />);
        await screen.findByText('Speicherfehler');
        expect(screen.queryByText('Synchronisiert')).toBeNull();
        await screen.findByText(/Lokale Speicherung fehlgeschlagen/);
        expect(itemUpsert).not.toHaveBeenCalled();
        expect(legacyUpsert).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText('Vorrat', { selector: 'nav span' }));
        fireEvent.click(screen.getByRole('button', { name: `Lagerort ${stock.location}`, exact: true }));
        expect(screen.getByText(stock.name)).toBeTruthy();
      } finally {
        spy.mockRestore();
      }
    });

    test('preserves verified local inventory when cloud unexpectedly returns no records', async () => {
      existing();
      const cached = JSON.stringify({ stock: [stock], categories });
      localStorage.setItem(ownKey, cached);
      rows = [];

      render(<App />);
      await screen.findByText(/Cloud-Bestand ist unerwartet leer/);

      expect(localStorage.getItem(ownKey)).toBe(cached);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
    });

    test('failed recipe edit preserves existing attachment paths and form fields', async () => {
      existing();
      const meal = {
        id: 'existing-meal', name: 'Fictional existing meal', date: '2026-01-01',
        portions: 3, location: 'Großer Gefrierschrank',
        photoPath: household.id + '/recipes/existing.png',
        pdfPath: household.id + '/recipes/existing.pdf'
      };
      rows.push(row('meal', meal));
      client.rpc.mockResolvedValueOnce({ error: { message: 'Simulated recipe write failure' } });

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      const before = savedData();
      fireEvent.click(screen.getByText('Gefrierschrank', { selector: 'nav span' }));
      for (const summary of document.querySelectorAll('.freezer-inventory-section > details:not([open]) > summary')) fireEvent.click(summary);
      for (const summary of document.querySelectorAll('.freezer-inventory-column[data-empty="false"] > details:not([open]) > summary')) fireEvent.click(summary);
      fireEvent.click(screen.getByRole('button', { name: `Details: ${meal.name}` }));
      fireEvent.click(screen.getByTitle('Bearbeiten'));
      fireEvent.click(screen.getByLabelText('Aktuelles Foto entfernen'));
      fireEvent.click(screen.getByLabelText('Aktuelles PDF entfernen'));
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      await screen.findByText(/Bestandsänderung nicht bestätigt/);

      expect(savedData()).toEqual(before);
      expect(screen.getByLabelText('Aktuelles Foto entfernen').checked).toBe(true);
      expect(screen.getByLabelText('Aktuelles PDF entfernen').checked).toBe(true);
      expect(removeFiles).not.toHaveBeenCalled();
      expect(client.rpc).toHaveBeenCalledWith('edit_inventory_item', expect.objectContaining({
        p_payload: expect.objectContaining({ kind: 'meal', id: meal.id, expected: expect.objectContaining({ portions: 3, small: 0 }),
          changes: expect.objectContaining({ photoPath: '', pdfPath: '' }) })
      }));
      expect(itemUpsert).not.toHaveBeenCalled();
    });

    test('ignores a delayed cloud inventory response after sign-out', async () => {
      existing();
      let complete;
      const pending = new Promise(resolve => { complete = resolve; });
      const originalFrom = client.from.getMockImplementation();
      client.from.mockImplementationOnce(table => originalFrom(table));
      client.from.mockImplementationOnce(table => {
        const query = originalFrom(table);
        query.order.mockReturnValueOnce(pending);
        return query;
      });

      render(<App />);
      await waitFor(() => expect(client.from).toHaveBeenCalledWith('household_items'));
      const callback = client.auth.onAuthStateChange.mock.calls[0][0];
      await act(async () => callback('SIGNED_OUT', null));
      await act(async () => complete({ data: rows, error: null }));

      expect(screen.getByRole('heading', { name: 'Anmelden' })).toBeTruthy();
      expect(localStorage.getItem(ownKey)).toBeNull();
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
    });


    test('an upgrade preserves existing cloud records across all inventory sections', async () => {
      existing();
      const meal = {
        id: 'existing-meal', name: 'Fictional meal', date: '2026-01-01',
        portions: 3, small: 0, location: 'Großer Gefrierschrank',
        photoPath: household.id + '/recipes/existing.png',
        pdfPath: household.id + '/recipes/existing.pdf'
      };
      const records = {
        stock: ['stock', stock],
        freezerMeals: ['meal', meal],
        freezerLog: ['log', { id: 'existing-log', ts: '2026-01-01T10:00:00Z', scope: 'stock', type: 'in', name: stock.name, qty: 2, count: 1, unit: 'Packungen', location: stock.location, note: 'Fixture', by: 'test-user' }],
        catalog: ['catalog', { id: 'existing-catalog', name: 'Fictional product', packSize: 500, unit: 'g', usualPrice: 2, bestPrice: 1.5, targetPrice: 1.6, defaultLocation: 'Schrank 1', priceHistory: [{ date: '2026-01-01', price: 1.5, size: 500, shop: 'Rewe' }] }],
        shopping: ['shopping', { id: 'existing-shopping', name: 'Fictional shopping item', done: false, qty: 1 }],
        plan: ['plan', { id: 'plan:2099-01-01', date: '2099-01-01', mealId: meal.id, mealName: meal.name, portions: 1, done: false }],
        purchases: ['purchase', { id: 'existing-purchase', date: '2026-01-01', name: 'Fictional purchase', shop: 'Rewe', price: 2, qty: 1, usual: 2, saving: 0 }],
        cooks: ['cook', { id: 'cook:1', slot: 1, mealId: meal.id, name: meal.name }]
      };
      rows = [...categories.map(category => row('cat', category)), ...Object.values(records).map(([kind, record]) => row(kind, record))];
      const legacyCache = JSON.stringify(Object.fromEntries(Object.entries(records).map(([key, [, record]]) => [key, [record]])));
      localStorage.setItem('vorratsmanager-v1', legacyCache);

      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      const before = savedData();
      for (const [key, [, record]] of Object.entries(records)) {
        expect(before[key]).toEqual(expect.arrayContaining([expect.objectContaining(record)]));
      }
      await act(async () => fireEvent.click(screen.getByTitle('Abmelden')));
      expect(savedData()).toEqual(before);
      expect(localStorage.getItem('vorratsmanager-v1')).toBe(legacyCache);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
      expect(removeFiles).not.toHaveBeenCalled();
    });

  });

  describe('UX-05B: Shared kitchen persistence', () => {
    const layoutId = 'kitchen-layout:household';
    const kitchenLayout = { id: layoutId, walls: [{ id: 'wall:fictional', name: 'Fictional cloud wall', width: 10, height: 10, furniture: [] }] };
    function prepareKitchenHousehold(extra = []) {
      membership = { household_id: household.id, households: household };
      rows = [...categories.map(category => row('cat', category)), row('stock', stock), ...extra];
    }
    const kitchenButton = name => screen.getByRole('button', { name, exact: true });
    async function openKitchen() {
      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      fireEvent.click(screen.getByText('Vorrat', { selector: 'nav span' }));
      fireEvent.click(kitchenButton('Meine Küche'));
    }
    function addKitchenWallDraft({ editInitialWall = false } = {}) {
      fireEvent.click(kitchenButton('Küchenlayout bearbeiten'));
      if (editInitialWall) {
        expect(kitchenButton('Küchenwand 1').getAttribute('aria-pressed')).toBe('true');
        fireEvent.click(kitchenButton('Wand bearbeiten'));
      } else {
        fireEvent.click(kitchenButton('Wand hinzufügen'));
      }
      fireEvent.change(screen.getByLabelText('Name', { exact: true }), { target: { value: 'Shared fictional wall' } });
      fireEvent.click(kitchenButton('Wand übernehmen'));
    }

    test('saves a kitchen through one RPC, reconciles the confirmed layout and keeps inventory untouched', async () => {
      prepareKitchenHousehold();
      client.rpc.mockImplementationOnce(async (_action, request) => {
        rows.push(row('kitchen_layout', request.p_payload.next));
        return { data: { action: 'save_kitchen_layout', replayed: false, records: [{ id: layoutId, kind: 'kitchen_layout' }], used: [], missing: [] }, error: null };
      });
      await openKitchen();
      const before = savedData();
      addKitchenWallDraft({ editInitialWall: true });
      expect(client.rpc).not.toHaveBeenCalled();
      expect(savedData()).toEqual(before);
      fireEvent.click(kitchenButton('Küchenlayout speichern'));
      await waitFor(() => expect(savedData().kitchenLayouts[0]?.walls[0].name).toBe('Shared fictional wall'));
      await screen.findByRole('button', { name: 'Küchenlayout bearbeiten' });
      expect(savedData().kitchenLayouts[0].walls).toHaveLength(1);
      expect(client.rpc).toHaveBeenCalledTimes(1);
      expect(client.rpc).toHaveBeenCalledWith('save_kitchen_layout', expect.objectContaining({ p_household_id: household.id,
        p_payload: { expected: null, next: expect.objectContaining({ id: layoutId, walls: [expect.objectContaining({ name: 'Shared fictional wall', width: 24, height: 14, furniture: [] })] }) } }));
      expect({ ...savedData(), kitchenLayouts: before.kitchenLayouts }).toEqual(before);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(itemDelete).not.toHaveBeenCalled();
    });

    test('retains the editor draft and previous cache after a definitive conflict', async () => {
      prepareKitchenHousehold([row('kitchen_layout', kitchenLayout)]);
      client.rpc.mockResolvedValueOnce({ error: { code: 'PT409', message: 'Kitchen layout changed' } });
      await openKitchen();
      const before = savedData();
      addKitchenWallDraft();
      fireEvent.click(kitchenButton('Küchenlayout speichern'));
      await screen.findByText(/Dein Entwurf bleibt erhalten/);
      expect(kitchenButton('Shared fictional wall')).toBeTruthy();
      expect(savedData()).toEqual(before);
      expect(client.rpc.mock.calls[0][1].p_payload.expected).toEqual(kitchenLayout);
      expect(itemUpsert).not.toHaveBeenCalled();
      fireEvent.click(kitchenButton('Abbrechen'));
      expect(kitchenButton('Fictional cloud wall')).toBeTruthy();
    });

    test('loads a confirmed layout from cloud and follows a household-scoped realtime update', async () => {
      prepareKitchenHousehold([row('kitchen_layout', kitchenLayout)]);
      await openKitchen();
      expect(kitchenButton('Fictional cloud wall')).toBeTruthy();
      const before = savedData();
      const next = { ...kitchenLayout, walls: [{ ...kitchenLayout.walls[0], name: 'Remote fictional wall' }] };
      const callback = channel.on.mock.calls.find(([, filter]) => filter.event === '*')[2];
      await act(async () => callback({ eventType: 'UPDATE', new: { ...row('kitchen_layout', next), household_id: household.id, client: null } }));
      expect(await screen.findByRole('button', { name: 'Remote fictional wall' })).toBeTruthy();
      expect(savedData().kitchenLayouts).toEqual([next]);
      expect({ ...savedData(), kitchenLayouts: before.kitchenLayouts }).toEqual(before);
      expect(client.rpc).not.toHaveBeenCalled();
      expect(itemUpsert).not.toHaveBeenCalled();
    });
  });
}

export function registerHouseholdCloudContinuity() {
  registerFixtureHooks();

  describe('DB-04: complete cloud loading', () => {
    function existingLargeHousehold(total) {
      membership = { household_id: household.id, households: household };
      rows = categories.map(category => row('cat', category));
      for (let i = 0; i < total - categories.length; i++) {
        rows.push(row('stock', { ...stock, id: `stock-${String(i).padStart(6, '0')}`, name: `Fixture ${i}` }));
      }
    }

    test.each([999, 1000, 1001, 5000])('loads all %i household records without reseeding', async total => {
      existingLargeHousehold(total);
      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      expect(savedData().stock).toHaveLength(total - categories.length);
      expect(new Set(savedData().stock.map(r => r.id)).size).toBe(total - categories.length);
      expect(savedData().categories).toEqual(categories);
      expect(pageRead).toHaveBeenCalledTimes(Math.ceil(total / 500) + 1);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
    }, 10000);

    test('a second-page failure keeps the original cache read-only and allows a full retry', async () => {
      existingLargeHousehold(1001);
      const ownKey = 'vorratsmanager:v2:user:test-user:household:test-household';
      const cached = JSON.stringify({ stock: [stock], categories });
      localStorage.setItem(ownKey, cached);
      pageRead.mockImplementationOnce(async (...args) => pageFromRows(...args));
      pageRead.mockResolvedValueOnce({ data: null, error: { message: 'Simulated second page failure' } });
      render(<App />);
      await screen.findByText(/Simulated second page failure/);
      expect(localStorage.getItem(ownKey)).toBe(cached);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
      expect(screen.queryByText('Synchronisiert')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Cloud-Daten erneut laden' }));
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      expect(savedData().stock).toHaveLength(998);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
    });

    test('re-reads changes to already scanned rows and inserts before the cursor', async () => {
      existingLargeHousehold(1001);
      pageRead.mockImplementationOnce(async (...args) => {
        const page = pageFromRows(...args);
        const added = row('stock', { ...stock, id: 'aaa-new', name: 'New remote product' });
        const modified = row('stock', { ...rows.find(r => r.id === 'stock-000000').data, closed: 8 });
        rows = rows.filter(r => !['stock-000000', 'stock-000001'].includes(r.id)).concat(added, modified);
        const onChange = channel.on.mock.calls.find(([, filter]) => filter.event === '*')[2];
        const onDelete = channel.on.mock.calls.find(([, filter]) => filter.event === 'DELETE')[2];
        onChange({ eventType: 'INSERT', new: { ...added, household_id: household.id } });
        onChange({ eventType: 'UPDATE', new: { ...modified, household_id: household.id } });
        onDelete({ eventType: 'DELETE', old: { id: 'stock-000001', household_id: household.id } });
        return page;
      });
      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      const items = savedData().stock;
      expect(items).toHaveLength(998);
      expect(items.find(r => r.id === 'aaa-new')?.name).toBe('New remote product');
      expect(items.find(r => r.id === 'stock-000000')?.closed).toBe(8);
      expect(items.some(r => r.id === 'stock-000001')).toBe(false);
      expect(pageRead.mock.calls.filter(([cursor]) => cursor === null)).toHaveLength(2);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
    });

    test('does not migrate legacy data when an apparently empty scan was invalidated by a concurrent insert', async () => {
      membership = { household_id: household.id, households: household };
      rows = [];
      legacy = { data: { stock: [{ ...stock, id: 'legacy-stock' }], categories } };
      pageRead.mockImplementationOnce(async (...args) => {
        const page = pageFromRows(...args);
        rows = [...categories.map(category => row('cat', category)), row('stock', stock)];
        const onChange = channel.on.mock.calls.find(([, filter]) => filter.event === '*')[2];
        onChange({ eventType: 'INSERT', new: { ...row('stock', stock), household_id: household.id } });
        return page;
      });
      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      expect(savedData().stock).toEqual([expect.objectContaining({ id: stock.id })]);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
    });

    test('waits for subscription confirmation before reading and retries a failed subscription', async () => {
      existingLargeHousehold(1001);
      let confirmSubscription;
      channel.subscribe.mockImplementationOnce(callback => { confirmSubscription = callback; return channel; });
      render(<App />);
      await waitFor(() => expect(confirmSubscription).toBeTypeOf('function'));
      expect(pageRead).not.toHaveBeenCalled();
      await act(async () => confirmSubscription('CHANNEL_ERROR'));
      await screen.findByText(/Realtime-Verbindung nicht verfügbar/);
      expect(pageRead).not.toHaveBeenCalled();
      expect(itemUpsert).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Cloud-Daten erneut laden' }));
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      expect(savedData().stock).toHaveLength(998);
    });

    test('UX-02: a lost Realtime subscription invalidates the displayed confirmation', async () => {
      existingLargeHousehold(1001);
      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      const callback = channel.subscribe.mock.calls[0][0];
      const before = savedData();
      await act(async () => callback('CHANNEL_ERROR'));
      expect(screen.getByText('Nicht synchronisiert')).toBeTruthy();
      expect(screen.queryByText('Synchronisiert')).toBeNull();
      expect(screen.getByText(/Cloud-Bestand nach Verbindungsunterbrechung/)).toBeTruthy();
      expect(screen.getByText(/Melde dich anschließend ab und erneut an/)).toBeTruthy();
      await act(async () => callback('SUBSCRIBED'));
      expect(screen.queryByText('Synchronisiert')).toBeNull();
      expect(savedData()).toEqual(before);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
    });

    test('UX-02: returning online without a new snapshot cannot restore the synchronized indicator', async () => {
      existingLargeHousehold(20);
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      try {
        await mountWithSettledStartup();
        await screen.findByText('Synchronisiert', { selector: 'header span' });
        const before = savedData();
        const reads = pageRead.mock.calls.length;
        await act(async () => {
          online.mockReturnValue(false);
          window.dispatchEvent(new Event('offline'));
        });
        expect(screen.getByText('Offline')).toBeTruthy();
        await act(async () => {
          online.mockReturnValue(true);
          window.dispatchEvent(new Event('online'));
        });
        expect(screen.getByText('Nicht synchronisiert')).toBeTruthy();
        expect(screen.queryByText('Synchronisiert')).toBeNull();
        expect(screen.getByText(/Cloud-Bestand nach Verbindungsunterbrechung/)).toBeTruthy();
        expect(pageRead).toHaveBeenCalledTimes(reads);
        expect(savedData()).toEqual(before);
        expect(itemUpsert).not.toHaveBeenCalled();
        expect(legacyUpsert).not.toHaveBeenCalled();
      } finally {
        online.mockRestore();
      }
    });

    test('does not publish an incomplete result when Realtime disconnects during paging', async () => {
      existingLargeHousehold(1001);
      pageRead.mockImplementationOnce(async (...args) => {
        const page = pageFromRows(...args);
        channel.subscribe.mock.calls[0][0]('CLOSED');
        return page;
      });
      await mountWithSettledStartup();
      await screen.findByText(/Realtime-Verbindung unterbrochen/);
      expect(savedData()).toBeNull();
      expect(screen.queryByText('Synchronisiert')).toBeNull();
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
    });
  });

  describe('ARCH-05: Household lifecycle continuity', () => {
    async function openSetup() {
      await act(async () => { render(<App />); });
      const join = await screen.findByRole('button', { name: 'Beitreten' });
      await waitFor(() => expect(join.disabled).toBe(false));
      return join;
    }

    test('joins a household using a normalized invitation code', async () => {
      const join = await openSetup();
      fireEvent.change(screen.getByPlaceholderText('Einladungscode'), { target: { value: '  test-code  ' } });
      await act(async () => { fireEvent.click(join); });
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      expect(client.rpc).toHaveBeenCalledWith('join_household', { invite_code: 'TEST-CODE' });
      expect(screen.getByText(`Haushalt: ${household.name}`)).toBeTruthy();
      expect(savedData().stock).toEqual([]);
    });

    test('a failed join preserves the invitation draft and permits a retry', async () => {
      client.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'Fictional invitation error' } });
      const join = await openSetup();
      const input = screen.getByPlaceholderText('Einladungscode');
      fireEvent.change(input, { target: { value: 'test-code' } });
      await act(async () => { fireEvent.click(join); });
      expect((await screen.findByRole('status')).textContent).toBe('Fictional invitation error');
      expect(screen.getByPlaceholderText('Einladungscode').value).toBe('test-code');
      expect(join.disabled).toBe(false);
      expect(savedData()).toBeNull();
      await act(async () => { fireEvent.click(join); });
      await screen.findByText('Synchronisiert', { selector: 'header span' });
      expect(client.rpc).toHaveBeenCalledTimes(2);
      expect(screen.getByText(`Haushalt: ${household.name}`)).toBeTruthy();
    });

    test('ignores a delayed household creation result after sign-out', async () => {
      let resolveCreate;
      client.rpc.mockReturnValueOnce(new Promise(resolve => { resolveCreate = resolve; }));
      await openSetup();
      const create = screen.getByRole('button', { name: 'Haushalt erstellen' });
      await act(async () => { fireEvent.click(create); });
      expect(client.rpc).toHaveBeenCalledWith('create_household', { household_name: 'Unser Zuhause' });
      const callback = client.auth.onAuthStateChange.mock.calls[0][0];
      await act(async () => { callback('SIGNED_OUT', null); });
      await act(async () => { resolveCreate({ data: household.id, error: null }); });
      expect(screen.getByRole('heading', { name: 'Anmelden' })).toBeTruthy();
      expect(client.from).not.toHaveBeenCalledWith('households');
      expect(client.channel).not.toHaveBeenCalled();
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(savedData()).toBeNull();
    });
  });

  describe('ARCH-05: Logout continuity', () => {
    async function openExistingHousehold() {
      membership = { household_id: household.id, households: household };
      rows = [...categories.map(category => row('cat', category)), row('stock', stock)];
      await mountWithSettledStartup();
      await screen.findByText('Synchronisiert', { selector: 'header span' });
    }

    test('a failed logout retains the confirmed household and permits retry', async () => {
      await openExistingHousehold();
      const before = savedData();
      client.auth.signOut.mockResolvedValueOnce({ error: { message: 'Fictional logout failure' } });
      await act(async () => { fireEvent.click(screen.getByTitle('Abmelden')); });
      expect((await screen.findByRole('status')).textContent).toBe('Fictional logout failure');
      expect(screen.getByText(`Haushalt: ${household.name}`)).toBeTruthy();
      expect(savedData()).toEqual(before);
      expect(client.removeChannel).not.toHaveBeenCalled();
      await act(async () => { fireEvent.click(screen.getByTitle('Abmelden')); });
      await screen.findByRole('heading', { name: 'Anmelden' });
      expect(client.auth.signOut).toHaveBeenCalledTimes(2);
      expect(savedData()).toEqual(before);
    });

    test('cancelling logout preserves an unsaved shopping draft', async () => {
      await openExistingHousehold();
      const before = savedData();
      fireEvent.click(screen.getByText('Einkaufsliste', { selector: 'nav span' }));
      fireEvent.change(screen.getByPlaceholderText('Produkt hinzufügen…'), { target: { value: 'Fictional draft' } });
      globalThis.confirm.mockReturnValueOnce(false);
      await act(async () => { fireEvent.click(screen.getByTitle('Abmelden')); });
      expect(globalThis.confirm).toHaveBeenCalledWith(expect.stringContaining('Trotzdem abmelden?'));
      expect(client.auth.signOut).not.toHaveBeenCalled();
      expect(screen.getByPlaceholderText('Produkt hinzufügen…').value).toBe('Fictional draft');
      expect(screen.getByTitle('Abmelden').disabled).toBe(false);
      expect(savedData()).toEqual(before);
    });

    test('a late logout result cannot clear a newer session', async () => {
      await openExistingHousehold();
      const before = savedData();
      let resolveLogout;
      client.auth.signOut.mockReturnValueOnce(new Promise(resolve => { resolveLogout = resolve; }));
      await act(async () => { fireEvent.click(screen.getByTitle('Abmelden')); });
      expect(client.auth.signOut).toHaveBeenCalledTimes(1);
      membership = null;
      const callback = client.auth.onAuthStateChange.mock.calls[0][0];
      await act(async () => { callback('SIGNED_IN', { user: { id: 'new-test-user', email: 'new@example.invalid' } }); });
      await screen.findByRole('heading', { name: 'Haushalt einrichten' });
      await act(async () => { resolveLogout({ error: null }); });
      expect(screen.getByRole('heading', { name: 'Haushalt einrichten' })).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'Anmelden' })).toBeNull();
      expect(savedData()).toEqual(before);
      expect(localStorage.getItem('vorratsmanager:v2:user:new-test-user:household:test-household')).toBeNull();
    });
  });

  describe('ARCH-06: Realtime continuity', () => {
    test('navigation retains one subscription and unmount invalidates its callbacks', async () => {
      membership = {
        household_id: household.id,
        households: household
      };

      rows = [
        ...categories.map(category => row('cat', category)),
        row('stock', stock)
      ];

      let view;

      await act(async () => {
        view = render(<App />);
      });

      await screen.findByText('Synchronisiert', { selector: 'header span' });

      expect(client.channel).toHaveBeenCalledTimes(1);
      expect(channel.subscribe).toHaveBeenCalledTimes(1);

      fireEvent.click(navigationButton('Vorrat'));

      expect(client.channel).toHaveBeenCalledTimes(1);
      expect(channel.subscribe).toHaveBeenCalledTimes(1);

      const onChange = channel.on.mock.calls
        .find(([, filter]) => filter.event === '*')[2];

      const before = savedData();

      view.unmount();

      expect(client.removeChannel).toHaveBeenCalledTimes(1);
      expect(client.removeChannel).toHaveBeenCalledWith(channel);

      await act(async () => {
        onChange({
          eventType: 'UPDATE',
          new: {
            ...row('stock', { ...stock, closed: 99 }),
            household_id: household.id
          }
        });
      });

      expect(savedData()).toEqual(before);
    });

    test('ignores own events and foreign household events but applies verified remote changes', async () => {
      await createHousehold();

      const [inserted] = itemUpsert.mock.calls[0];
      const ownClient = inserted[0].client;

      expect(ownClient).toBeTruthy();

      const onChange = channel.on.mock.calls
        .find(([, filter]) => filter.event === '*')[2];

      const onDelete = channel.on.mock.calls
        .find(([, filter]) => filter.event === 'DELETE')[2];

      const event = {
        eventType: 'INSERT',
        new: {
          ...row('stock', stock),
          household_id: household.id
        }
      };

      await act(async () => {
        onChange({
          ...event,
          new: { ...event.new, client: ownClient }
        });

        onChange({
          ...event,
          new: {
            ...event.new,
            household_id: 'other-fictional-household',
            client: 'remote-fictional-client'
          }
        });
      });

      expect(savedData().stock).toEqual([]);

      await act(async () => {
        onChange({
          ...event,
          new: {
            ...event.new,
            client: 'remote-fictional-client'
          }
        });
      });

      expect(savedData().stock).toEqual([
        expect.objectContaining(stock)
      ]);

      await act(async () => {
        onDelete({
          eventType: 'DELETE',
          old: {
            id: stock.id,
            household_id: 'other-fictional-household'
          }
        });
      });

      expect(savedData().stock).toHaveLength(1);

      await act(async () => {
        onDelete({
          eventType: 'DELETE',
          old: {
            id: stock.id,
            household_id: household.id
          }
        });
      });

      expect(savedData().stock).toEqual([]);
      expect(itemUpsert).toHaveBeenCalledTimes(1);
    });
  });
}

export function registerHouseholdCloudShopping() {
  registerFixtureHooks();

  describe('BUG-01: Derived cloud shopping requirements', () => {
    const requirementId = 'auto:' + stock.id;

    async function openShopping(extraRows) {
      membership = {
        household_id: household.id,
        households: household
      };

      rows = [
        ...categories.map(category => row('cat', category)),
        ...extraRows
      ];

      await mountWithSettledStartup();

      await screen.findByText('Synchronisiert', { selector: 'header span' });

      fireEvent.click(navigationButton('Einkaufsliste'));
    }

    function receive(kind, data, eventType = 'UPDATE') {
      const callback = channel.on.mock.calls.find(
        ([, filter]) => filter.event === '*'
      )[2];

      act(() => callback({
        eventType,
        new: {
          ...row(kind, data),
          household_id: household.id,
          client: 'fictional-other-device'
        }
      }));
    }

    function receiveDeletion(id) {
      const callback = channel.on.mock.calls.find(
        ([, filter]) => filter.event === 'DELETE'
      )[2];

      act(() => callback({
        eventType: 'DELETE',
        old: {
          id,
          household_id: household.id
        }
      }));
    }

    function expectNoCloudWrites() {
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
      expect(client.rpc).not.toHaveBeenCalled();
    }

    test('displays missing requirements immediately without creating cloud rows', async () => {
      await openShopping([
        row('stock', {
          ...stock,
          closed: 0,
          min: 2
        })
      ]);

      expect(screen.getByText('2\u00d7 ' + stock.name))
        .toBeTruthy();

      expect(savedData().shopping).toEqual([]);

      expect(screen.getByRole('button', {
        name: 'Kauf erfassen'
      }).disabled).toBe(false);

      expectNoCloudWrites();
    });

    test('recalculates stale requirements after remote stock changes without writes', async () => {
      const initialStock = {
        ...stock,
        closed: 0,
        min: 3
      };

      const staleShopping = {
        id: requirementId,
        stockId: stock.id,
        name: stock.name,
        qty: 99,
        done: false,
        auto: true
      };

      await openShopping([
        row('stock', initialStock),
        row('shopping', staleShopping)
      ]);

      expect(screen.getByText('3\u00d7 ' + stock.name))
        .toBeTruthy();

      receive('stock', { ...initialStock, closed: 1 });

      expect(screen.queryByText('3\u00d7 ' + stock.name))
        .toBeNull();

      expect(screen.getByText('2\u00d7 ' + stock.name))
        .toBeTruthy();

      receive('stock', { ...initialStock, closed: 3 });

      expect(document.querySelectorAll('.item-row'))
        .toHaveLength(0);

      receive('stock', initialStock);

      expect(screen.getByText('3\u00d7 ' + stock.name))
        .toBeTruthy();

      receiveDeletion(stock.id);

      expect(document.querySelectorAll('.item-row'))
        .toHaveLength(0);

      // Keep confirmed server rows separate from projected items.
      expect(savedData().shopping).toEqual([staleShopping]);

      expectNoCloudWrites();
    });

    test('recalculates requirements when a recipe is planned or removed remotely', async () => {
      await openShopping([
        row('stock', { ...stock, closed: 1, min: 1 }),
        row('meal', {
          id: 'recipe-1',
          name: 'Fictional recipe',
          portions: 0,
          location: 'Gro\u00dfer Gefrierschrank',
          ingredients: [{
            stockId: stock.id,
            name: stock.name,
            qty: 3
          }]
        })
      ]);

      expect(document.querySelectorAll('.item-row'))
        .toHaveLength(0);

      receive('cook', {
        id: 'cook:1',
        slot: 1,
        mealId: 'recipe-1'
      }, 'INSERT');

      expect(screen.getByText('3\u00d7 ' + stock.name))
        .toBeTruthy();

      receiveDeletion('cook:1');

      expect(document.querySelectorAll('.item-row'))
        .toHaveLength(0);

      expect(savedData().shopping).toEqual([]);

      expectNoCloudWrites();
    });

    test('applies remote dismissal and restoration decisions without regeneration writes', async () => {
      await openShopping([
        row('stock', { ...stock, closed: 0, min: 2 })
      ]);

      const decision = {
        id: 'dismiss:' + requirementId,
        dismissalFor: requirementId,
        dismissedUntil: Date.now() + 3600000,
        name: stock.name,
        auto: true,
        done: false,
        qty: 1
      };

      receive('shopping', decision, 'INSERT');

      expect(document.querySelectorAll('.item-row'))
        .toHaveLength(0);

      expect(screen.getByText('Ausgeblendete Produkte (1)'))
        .toBeTruthy();

      receiveDeletion(decision.id);

      expect(screen.getByText('2\u00d7 ' + stock.name))
        .toBeTruthy();

      expect(screen.queryByText('Ausgeblendete Produkte (1)'))
        .toBeNull();

      expectNoCloudWrites();
    });

    test('allows an explicit check on a requirement without a persisted shopping row', async () => {
      await openShopping([
        row('stock', { ...stock, closed: 0, min: 2 })
      ]);

      expect(savedData().shopping).toEqual([]);

      const itemRow = screen.getByText('2\u00d7 ' + stock.name)
        .closest('.item-row');

      fireEvent.click(itemRow.querySelector('button.check'));

      await waitFor(() => {
        expect(savedData().shopping.find(
          item => item.checkedFor === requirementId
        )).toMatchObject({
          qty: 2
        });
      });

      expect(savedData().stock[0].closed).toBe(0);
      expect(savedData().freezerLog).toEqual([]);

      expect(client.rpc).not.toHaveBeenCalled();

      expect(itemUpsert.mock.calls.flatMap(call => call[0]))
        .toEqual([
          expect.objectContaining({
            kind: 'shopping',
            id: 'check:' + requirementId
          })
        ]);

      expect(savedData().shopping.some(
        item => item.id === requirementId
      )).toBe(false);

      expect(itemUpsert.mock.calls.flatMap(call => call[0])
        .every(record => record.kind === 'shopping'))
        .toBe(true);

      fireEvent.click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
      expect(screen.getByRole('button', {
        name: 'Kauf erfassen'
      }).disabled).toBe(false);
    });

    test('adding a manual item does not materialize automatic requirements', async () => {
      await openShopping([
        row('stock', { ...stock, closed: 0, min: 2 })
      ]);

      expect(savedData().shopping).toEqual([]);

      fireEvent.change(
        screen.getByPlaceholderText(
          'Produkt hinzuf\u00fcgen\u2026'
        ),
        { target: { value: 'Fictional manual item' } }
      );

      fireEvent.click(screen.getByRole('button', {
        name: 'Hinzuf\u00fcgen'
      }));

      await waitFor(() => {
        expect(savedData().shopping).toHaveLength(1);
      });

      expect(savedData().shopping[0]).toMatchObject({
        name: 'Fictional manual item',
        done: false,
        qty: 1
      });

      expect(screen.getByText(
        '2\u00d7 ' + stock.name
      )).toBeTruthy();

      expect(itemUpsert).toHaveBeenCalledTimes(1);

      expect(itemUpsert.mock.calls[0][0]).toEqual([
        expect.objectContaining({
          kind: 'shopping',
          data: expect.objectContaining({
            name: 'Fictional manual item'
          })
        })
      ]);

      expect(client.rpc).not.toHaveBeenCalled();
    });

    test('dismissing a derived requirement writes only the independent decision', async () => {
      await openShopping([
        row('stock', { ...stock, closed: 0, min: 2 })
      ]);

      const item = screen.getByText(
        '2\u00d7 ' + stock.name
      ).closest('.item-row');

      fireEvent.click(screen.getByRole('button', { name: stock.name + ' Aktionen' }));
      fireEvent.click(
        item.querySelector('[title="L\u00f6schen"]')
      );

      await waitFor(() => {
        expect(savedData().shopping).toHaveLength(1);
      });

      expect(savedData().shopping[0]).toMatchObject({
        id: 'dismiss:' + requirementId,
        dismissalFor: requirementId,
        done: false
      });

      expect(document.querySelectorAll('.item-row'))
        .toHaveLength(0);

      expect(screen.getByText(
        'Ausgeblendete Produkte (1)'
      )).toBeTruthy();

      expect(itemUpsert).toHaveBeenCalledTimes(1);

      expect(itemUpsert.mock.calls[0][0]).toEqual([
        expect.objectContaining({
          kind: 'shopping',
          id: 'dismiss:' + requirementId
        })
      ]);

      expect(client.rpc).not.toHaveBeenCalled();
      expect(savedData().stock[0].closed).toBe(0);
      expect(savedData().freezerLog).toEqual([]);
    });

    test('expires a dismissal after returning to the app without cloud writes', async () => {
      const expiration = Date.now() + 60000;

      const decision = {
        id: 'dismiss:' + requirementId,
        dismissalFor: requirementId,
        dismissedUntil: expiration,
        name: stock.name,
        auto: true,
        done: false,
        qty: 1
      };

      await openShopping([
        row('stock', { ...stock, closed: 0, min: 2 }),
        row('shopping', decision)
      ]);

      expect(document.querySelectorAll('.item-row'))
        .toHaveLength(0);

      const before = structuredClone(savedData());

      const clock = vi.spyOn(Date, 'now')
        .mockReturnValue(expiration);

      const visibility = vi.spyOn(
        document, 'visibilityState', 'get'
      ).mockReturnValue('visible');

      try {
        act(() => {
          document.dispatchEvent(
            new Event('visibilitychange')
          );
        });

        expect(screen.getByText(
          '2\u00d7 ' + stock.name
        )).toBeTruthy();

        expect(screen.queryByText(
          'Ausgeblendete Produkte (1)'
        )).toBeNull();

        expect(savedData()).toEqual(before);

        expectNoCloudWrites();
      } finally {
        clock.mockRestore();
        visibility.mockRestore();
      }
    });

    test('clears legacy purchase history without removing the current requirement', async () => {
      const historical = {
        id: requirementId,
        stockId: stock.id,
        name: stock.name,
        qty: 5,
        auto: true,
        done: true
      };

      await openShopping([
        row('stock', { ...stock, closed: 0, min: 2 }),
        row('shopping', historical)
      ]);

      expect(screen.getByText('5\u00d7 ' + stock.name)
        .closest('.item-row').classList.contains('completed'))
        .toBe(true);

      expect(screen.getByText('2\u00d7 ' + stock.name)
        .closest('.item-row').classList.contains('completed'))
        .toBe(false);

      expect(savedData().shopping).toEqual([historical]);

      expectNoCloudWrites();
      expect(itemDelete).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
      fireEvent.click(screen.getByRole('button', {
        name: /Erledigtes/
      }));

      await waitFor(() => {
        expect(savedData().shopping).toEqual([]);
      });

      expect(screen.queryByText('5\u00d7 ' + stock.name))
        .toBeNull();

      expect(screen.getByText('2\u00d7 ' + stock.name))
        .toBeTruthy();

      expect(itemDelete).toHaveBeenCalledExactlyOnceWith(
        'id', [requirementId]
      );

      expect(itemUpsert).not.toHaveBeenCalled();
      expect(client.rpc).not.toHaveBeenCalled();

      expect(savedData().stock[0].closed).toBe(0);
      expect(savedData().freezerLog).toEqual([]);
    });

    test('invalidates an incompatible remote unit check without cloud writes', async () => {
      const initialStock = {
        ...stock,
        closed: 0,
        min: 2,
        unit: 'Dosen'
      };

      const decision = {
        id: 'check:' + requirementId,
        checkedFor: requirementId,
        name: stock.name,
        qty: 2,
        unit: 'Dosen',
        auto: true,
        done: false
      };

      await openShopping([
        row('stock', initialStock),
        row('shopping', decision)
      ]);

      const currentItem = () =>
        screen.getByText('2\u00d7 ' + stock.name)
          .closest('.item-row');

      expect(currentItem().classList.contains('completed'))
        .toBe(true);

      expect(currentItem().textContent).toContain('Dosen');

      receive('stock', {
        ...initialStock,
        unit: 'Gl\u00e4ser'
      });

      expect(currentItem().classList.contains('completed'))
        .toBe(false);

      expect(currentItem().textContent)
        .toContain('Gl\u00e4ser');

      expect(savedData().shopping).toEqual([decision]);
      expect(savedData().stock[0].closed).toBe(0);
      expect(savedData().freezerLog).toEqual([]);

      expectNoCloudWrites();
      expect(itemDelete).not.toHaveBeenCalled();
    });

    test.each([
      ['larger shortage', { closed: 1 }],
      ['different unit', { unit: 'Gläser' }],
      ['covered shortage', { closed: 4 }]
    ])('does not revive a server-invalidated check after %s returns to its former state', async (_label, change) => {
      const initialStock = { ...stock, closed: 2, min: 4, unit: 'Dosen' };
      const decision = {
        id: 'check:' + requirementId,
        checkedFor: requirementId,
        decisionToken: 'fictional-old-token',
        name: stock.name,
        qty: 2,
        unit: 'Dosen',
        auto: true,
        done: false
      };
      await openShopping([row('stock', initialStock), row('shopping', decision)]);

      fireEvent.click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
      const checkbox = checked => screen.getByRole('button', {
        name: stock.name + (checked ? ' abhaken aufheben' : ' abhaken'), exact: true
      });
      expect(checkbox(true).getAttribute('aria-pressed')).toBe('true');

      receive('stock', { ...initialStock, ...change });
      expect(screen.queryByRole('button', {
        name: stock.name + ' abhaken aufheben', exact: true
      })).toBeNull();
      receive('shopping', { ...decision, invalidated: true });
      receive('stock', initialStock);

      expect(checkbox(false).getAttribute('aria-pressed')).toBe('false');
      expect(savedData().shopping).toEqual([{ ...decision, invalidated: true }]);
      expectNoCloudWrites();
      expect(itemDelete).not.toHaveBeenCalled();

      // A genuinely new user action replaces the tombstone with a new token.
      fireEvent.click(checkbox(false));
      await waitFor(() => {
        expect(checkbox(true).getAttribute('aria-pressed')).toBe('true');
        const fresh = savedData().shopping.find(item => item.id === decision.id);
        expect(fresh.decisionToken).not.toBe(decision.decisionToken);
        expect(fresh.invalidated).toBeUndefined();
      });
      expect(itemUpsert).toHaveBeenCalledTimes(1);
      expect(savedData().stock[0].closed).toBe(2);
      expect(savedData().freezerLog).toEqual([]);
    });

    test('does not hide an increased legacy free ingredient or revive its stale completion', async () => {
      const recipe = {
        id: 'fictional-free-recipe', name: 'Fictional recipe', portions: 0,
        date: '2026-01-01', location: 'Großer Gefrierschrank',
        ingredients: [{ stockId: '', name: 'Onion', qty: 1 }]
      };
      const completion = { id: 'rez:onion', name: 'Onion', qty: 1, auto: true, done: true };
      await openShopping([
        row('meal', recipe),
        row('cook', { id: 'cook:1', slot: 1, mealId: recipe.id }),
        row('shopping', completion)
      ]);
      fireEvent.click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
      expect(screen.getByRole('button', { name: 'Onion abhaken aufheben' })).toBeTruthy();

      receive('meal', { ...recipe, ingredients: [{ stockId: '', name: 'Onion', qty: 3 }] });
      expect(screen.getByText('3× Onion')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Onion abhaken', exact: true })).toBeTruthy();
      receive('shopping', { ...completion, invalidated: true });
      receive('meal', recipe);
      expect(screen.getByRole('button', { name: 'Onion abhaken', exact: true })).toBeTruthy();
      expect(savedData().shopping).toEqual([{ ...completion, invalidated: true }]);
      expectNoCloudWrites();
    });
  });
}
