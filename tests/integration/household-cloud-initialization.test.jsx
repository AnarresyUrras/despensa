import React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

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
const itemUpsert = vi.fn(async () => ({ error: null }));
const legacyUpsert = vi.fn(async () => ({ error: null }));
const channel = {
  on: vi.fn(() => channel),
  subscribe: vi.fn(() => channel)
};
const signedUrls = vi.fn(async () => ({ data: [], error: null }));
const removeFiles = vi.fn(async () => ({ error: null }));
const client = {
  storage: { from: vi.fn(() => ({ createSignedUrls: signedUrls, remove: removeFiles })) },
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { user: { id: 'test-user', email: 'user@example.invalid' } } } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signOut: vi.fn(async () => ({ error: null }))
  },
  rpc: vi.fn(async () => ({ data: household.id, error: null })),
  from: vi.fn(table => {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      limit: vi.fn(() => query),
      order: vi.fn(async () => ({ data: rows, error: null })),
      in: vi.fn(async (_key, ids) => ({ data: rows.filter(r => ids.includes(r.id)), error: null })),
      maybeSingle: vi.fn(async () => ({
        data: table === 'household_members' ? membership : legacy,
        error: null
      })),
      single: vi.fn(async () => ({ data: household, error: null })),
      upsert: table === 'household_items' ? itemUpsert : legacyUpsert
    };
    return query;
  }),
  channel: vi.fn(() => channel),
  removeChannel: vi.fn()
};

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
  membership = null;
  rows = [];
  legacy = { data: {} };
  delete window.__vorratsChannel;
});

afterEach(() => {
  delete window.__vorratsChannel;
});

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

    await screen.findByText('Synchronisiert');
  }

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
    expect(options).toEqual({ onConflict: 'household_id,id' });
    for (const key of inventoryKeys) expect(savedData()[key].length, key).toBe(0);
  });

  test('existing household records are loaded without reseeding', async () => {
    membership = { household_id: household.id, households: household };
    rows = [...categories.map(category => row('cat', category)), row('stock', stock)];

    render(<App />);
    await screen.findByText('Synchronisiert');
    await waitFor(() => expect(savedData().stock).toHaveLength(1));

    expect(savedData().stock[0]).toMatchObject(stock);
    expect(savedData().categories).toEqual(categories);
    expect(itemUpsert).not.toHaveBeenCalled();
    expect(legacyUpsert).not.toHaveBeenCalled();
  });

  test('legacy household data is preserved during migration', async () => {
    membership = { household_id: household.id, households: household };
    legacy = { data: { stock: [stock], categories } };

    render(<App />);
    await screen.findByText('Synchronisiert');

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
    render(<App />);
    await screen.findByRole('button', { name: 'Haushalt erstellen' });
    expect(screen.queryByText(/teile den Code mit anderen Haushaltsmitgliedern/i)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Haushalt erstellen' }));
    await screen.findByText('Synchronisiert');
    expect(screen.queryByText(/Einladungscode:/i)).not.toBeNull();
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

    render(<App />);
    await screen.findByText('Synchronisiert');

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

    render(<App />);
    await screen.findByText('Synchronisiert');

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

    render(<App />);
    await screen.findByText('Synchronisiert');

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

    render(<App />);
    await screen.findByText('Synchronisiert');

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

    await screen.findByText('Synchronisiert');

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

    render(<App />);
    await screen.findByText('Synchronisiert');

    const previousCallback =
      channel.on.mock.calls[0][2];

    membership = {
      household_id: otherHousehold.id,
      households: otherHousehold
    };

    await act(async () => {
      changeSession(otherSession);
    });

    await screen.findByText('Synchronisiert');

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

    render(<App />);
    await screen.findByText('Synchronisiert');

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

    render(<App />);
    await screen.findByText('Synchronisiert');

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

  render(<App />);
  await screen.findByText('Synchronisiert');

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

  render(<App />);
  await screen.findByText('Synchronisiert');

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
    render(<App />);
    await screen.findByText('Synchronisiert');
    const before = savedData();
    fireEvent.click(screen.getByText('Vorrat', { selector: 'nav span' }));
    // Open the existing manual-entry form without invoking the camera.
    fireEvent.click(screen.getByText('Barcode scannen', { selector: 'button' }));
    const scanner = screen.getByText('Barcode scannen', { selector: 'b' }).closest('.card');
    fireEvent.click(scanner.querySelector('button'));
    fireEvent.change(screen.getByPlaceholderText('z. B. Basmatireis'), { target: { value: 'Pending pantry item' } });
    fireEvent.change(screen.getByLabelText('Geschlossene Packungen'), { target: { value: '5' } });
    const form = screen.getByPlaceholderText('z. B. Basmatireis').closest('form');
    fireEvent.submit(form);
    await screen.findByText(/Bestandsänderung nicht bestätigt/);
    expect(screen.getByPlaceholderText('z. B. Basmatireis').value).toBe('Pending pantry item');
    expect(screen.getByLabelText('Geschlossene Packungen').value).toBe('5');
    expect(savedData()).toEqual(before);
    fireEvent.click(await screen.findByRole('button', { name: 'Bestandsänderung erneut versuchen' }));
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
    render(<App />);
    await screen.findByText('Synchronisiert');
    await waitFor(() => expect(signedUrls).toHaveBeenCalledTimes(1));
    const authCallback = client.auth.onAuthStateChange.mock.calls[0][0];
    // The second user is also a member of this household.
    await act(async () => authCallback('SIGNED_IN', { user: { id: 'other-user', email: 'other@example.invalid' } }));
    await screen.findByText('Synchronisiert');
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
      await screen.findByText('Synchronisiert');
      await screen.findByText(/Lokale Speicherung fehlgeschlagen/);
      expect(itemUpsert).not.toHaveBeenCalled();
      expect(legacyUpsert).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Vorrat', { selector: 'nav span' }));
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

    render(<App />);
    await screen.findByText('Synchronisiert');
    const before = savedData();
    fireEvent.click(screen.getByText('Gefrierschrank', { selector: 'nav span' }));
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

    render(<App />);
    await screen.findByText('Synchronisiert');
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
