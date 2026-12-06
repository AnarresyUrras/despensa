import React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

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
const savedData = () => JSON.parse(localStorage.getItem('vorratsmanager-v1'));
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
const client = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { user: { id: 'test-user', email: 'user@example.invalid' } } } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } }))
  },
  rpc: vi.fn(async () => ({ data: household.id, error: null })),
  from: vi.fn(table => {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      limit: vi.fn(() => query),
      order: vi.fn(async () => ({ data: rows, error: null })),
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
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Haushalt erstellen' }));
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
