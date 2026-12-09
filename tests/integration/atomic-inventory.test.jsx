import React from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

const household = { id: 'test-household', name: 'Fictional household', join_code: 'TEST' };
const categories = [
  { id: 'cat:schrank-1', name: 'Schrank 1' },
  { id: 'cat:schrank-2', name: 'Schrank 2' },
  { id: 'cat:kuehlschrank', name: 'Kühlschrank' }
];
const meal = { id: 'test-meal', name: 'Fictional stew', date: '2026-01-01', portions: 9, small: 0, location: 'Großer Gefrierschrank' };
const stock = { id: 'test-stock', name: 'Fictional product', location: 'Schrank 1', unit: 'Packungen', closed: 2, opened: 0, min: 2 };
const row = (kind, data) => ({ id: data.id, kind, data });
const cache = () => JSON.parse(localStorage.getItem('vorratsmanager:v2:user:test-user:household:test-household'));
let App;
let rows;
let readError;
const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) };
const itemUpsert = vi.fn(async () => ({ error: null }));
const rpc = vi.fn();
const client = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { user: { id: 'test-user', email: 'user@example.invalid' } } } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signOut: vi.fn(async () => ({ error: null }))
  },
  storage: { from: vi.fn(() => ({ createSignedUrls: vi.fn(async () => ({ data: [], error: null })) })) },
  rpc,
  from: vi.fn(table => {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      limit: vi.fn(() => query),
      order: vi.fn(async () => ({ data: rows, error: null })),
      maybeSingle: vi.fn(async () => ({ data: table === 'household_members' ? { household_id: household.id, households: household } : null, error: null })),
      single: vi.fn(async () => ({ data: household, error: null })),
      in: vi.fn(async (_key, ids) => ({ data: rows.filter(r => ids.includes(r.id)), error: readError })),
      upsert: itemUpsert,
      delete: vi.fn(() => query)
    };
    return query;
  }),
  channel: vi.fn(() => channel),
  removeChannel: vi.fn()
};

function applyServerAdjustment(request) {
  const itemRow = rows.find(r => r.id === request.p_item_id);
  const item = { ...itemRow.data };
  if (itemRow.kind === 'stock') item[request.p_quantity] += request.p_delta;
  else {
    item.portions += request.p_delta;
    if (request.p_quantity === 'S') item.small += request.p_delta;
  }
  const movement = {
    id: 'op:' + request.p_operation_id, ts: '2026-01-01T10:00:00Z',
    scope: itemRow.kind === 'stock' ? 'stock' : 'freezer',
    type: request.p_delta < 0 ? 'out' : 'in', qty: Math.abs(request.p_delta),
    count: 1, name: item.name, location: item.location, unit: 'Packungen', note: '', by: 'user'
  };
  rows = rows.map(r => r.id === item.id ? row(itemRow.kind, item) : r);
  rows.push(row('log', movement));
  return { kind: itemRow.kind, item, movement, replayed: false };
}

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.invalid');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fictional-key');
  createClient.mockReturnValue(client);
  ({ default: App } = await import('../../src/App.jsx'));
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockReset();
  rpc.mockImplementation(async (_name, request) => ({ data: applyServerAdjustment(request), error: null }));
  itemUpsert.mockReset();
  itemUpsert.mockResolvedValue({ error: null });
  readError = null;
  rows = [...categories.map(c => row('cat', c)), row('meal', { ...meal }), row('stock', { ...stock })];
});

async function openTab(name) {
  render(<App />);
  await screen.findByText('Synchronisiert');
  fireEvent.click(screen.getByRole('button', { name, exact: true }));
}

const retryButton = () => screen.findByRole('button', { name: 'Bestandsänderung erneut versuchen' });

describe('DB-03: atomic inventory UI', () => {
  test('sends a stock delta and recalculates shopping without upserting inventory or history', async () => {
    await openTab('Vorrat');
    fireEvent.click(screen.getByTitle('Geschlossene Packung verbrauchen'));
    await waitFor(() => expect(cache().stock[0].closed).toBe(1));
    await waitFor(() => expect(cache().shopping.find(x => x.stockId === stock.id)?.qty).toBe(1));
    expect(rpc).toHaveBeenCalledWith('adjust_inventory_quantity', {
      p_household_id: household.id, p_operation_id: expect.any(String),
      p_item_id: stock.id, p_quantity: 'closed', p_delta: -1
    });
    expect(cache().freezerLog).toHaveLength(1);
    expect(itemUpsert.mock.calls.flatMap(call => call[0]).every(r => r.kind === 'shopping')).toBe(true);
  });

  test('retries a lost response using the original UUID and reads current portions, not the historical receipt', async () => {
    let receipt;
    rpc.mockImplementationOnce(async (_name, request) => {
      receipt = applyServerAdjustment(request);
      return { data: null, error: { message: 'Simulated lost response' } };
    });
    rpc.mockImplementationOnce(async () => ({ data: { ...receipt, replayed: true }, error: null }));
    await openTab('Gefrierschrank');
    fireEvent.click(screen.getByRole('button', { name: '1 entnehmen', exact: true }));
    const retry = await retryButton();
    expect(cache().freezerMeals[0].portions).toBe(9);
    // Another device changes the item after the first operation has committed.
    rows = rows.map(r => r.id === meal.id ? row('meal', { ...r.data, portions: 7 }) : r);
    fireEvent.click(retry);
    await waitFor(() => expect(cache().freezerMeals[0].portions).toBe(7));
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[0][1]).toEqual(rpc.mock.calls[1][1]);
    expect(cache().freezerLog).toHaveLength(1);
    expect(itemUpsert).not.toHaveBeenCalled();
  });

  test('after a confirmed write and failed read, retries reconciliation without sending a second adjustment', async () => {
    readError = { message: 'Simulated read failure' };
    await openTab('Gefrierschrank');
    fireEvent.click(screen.getByTitle('1 S-Portion hinzufügen'));
    const retry = await retryButton();
    expect(cache().freezerMeals[0].portions).toBe(9);
    readError = null;
    fireEvent.click(retry);
    await waitFor(() => expect(cache().freezerMeals[0].portions).toBe(10));
    expect(cache().freezerMeals[0].small).toBe(1);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(itemUpsert).not.toHaveBeenCalled();
  });

  test('a definite server rejection does not persist or fall back to an absolute quantity write', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'Insufficient quantity' } });
    await openTab('Gefrierschrank');
    fireEvent.click(screen.getByRole('button', { name: '1 entnehmen', exact: true }));
    await screen.findByText(/Bestandsänderung abgelehnt/);
    expect(cache().freezerMeals[0].portions).toBe(9);
    expect(cache().freezerLog).toHaveLength(0);
    expect(itemUpsert).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Bestandsänderung erneut versuchen' })).toBeNull();
  });
});

function pastPlan(portions = 2, daysAgo = 1) {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  const day = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return { id: 'plan:' + day, date: day, mealId: meal.id, mealName: meal.name, portions, done: false };
}

function completeServerPlan(plan, available = 7, shortfall = 0) {
  const deducted = plan.portions - shortfall;
  const movement = {
    id: 'plan-op:fixture', ts: new Date().toISOString(), scope: 'freezer', type: 'out',
    name: meal.name, qty: deducted, count: 1, unit: 'Portionen', location: meal.location, note: 'Geplant', by: 'user'
  };
  const movementId = deducted ? movement.id : null;
  rows = rows.map(r => r.id === meal.id ? row('meal', { ...r.data, portions: available }) :
    r.id === plan.id ? row('plan', { ...r.data, done: true, completion: { movementId, deducted, shortfall } }) : r);
  if (deducted) rows.push(row('log', movement));
  return { status: 'completed', meal_id: meal.id, movement_id: movementId, shortfall };
}

describe('DB-03: atomic meal planning', () => {
  test('completes a due plan through one RPC and reconciles confirmed records without direct writes', async () => {
    const plan = pastPlan();
    rows.push(row('plan', plan));
    rpc.mockImplementation(async () => ({ data: completeServerPlan(plan), error: null }));
    render(<App />);
    await waitFor(() => expect(cache()?.plan[0]?.done).toBe(true));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('complete_meal_plan', {
      p_household_id: household.id, p_plan_id: plan.id
    });
    expect(cache().freezerMeals[0].portions).toBe(7);
    expect(cache().freezerLog).toHaveLength(1);
    expect(itemUpsert).not.toHaveBeenCalled();
  });

  test('reports insufficient portions and uses the confirmed remaining stock', async () => {
    const plan = pastPlan(12);
    rows.push(row('plan', plan));
    rpc.mockImplementation(async () => ({ data: completeServerPlan(plan, 0, 3), error: null }));
    render(<App />);
    await screen.findByText(/3 Portion\(en\) fehlten/);
    expect(cache().plan[0].done).toBe(true);
    expect(cache().freezerMeals[0].portions).toBe(0);
    expect(cache().freezerLog[0].qty).toBe(9);
    expect(itemUpsert).not.toHaveBeenCalled();
  });

  test('retries an ambiguous completion using the same plan ID and reads the current stock', async () => {
    const plan = pastPlan();
    rows.push(row('plan', plan));
    let receipt;
    rpc.mockImplementationOnce(async () => {
      receipt = completeServerPlan(plan);
      return { data: null, error: { message: 'Simulated lost response' } };
    });
    rpc.mockImplementationOnce(async () => ({ data: { ...receipt, status: 'already_completed' }, error: null }));
    render(<App />);
    await screen.findByText(/Essensplan konnte nicht abgeglichen werden/);
    expect(cache().plan[0].done).toBe(false);
    // Another device subsequently consumes a portion.
    rows = rows.map(r => r.id === meal.id ? row('meal', { ...r.data, portions: 6 }) : r);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    try {
      fireEvent(document, new Event('visibilitychange'));
      await waitFor(() => expect(cache().plan[0].done).toBe(true));
    } finally {
      visibility.mockRestore();
    }
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(cache().freezerMeals[0].portions).toBe(6);
    expect(cache().freezerLog).toHaveLength(1);
    expect(itemUpsert).not.toHaveBeenCalled();
  });

  test('does not send a completion request for today or a future plan', async () => {
    rows.push(row('plan', pastPlan(2, 0)), row('plan', pastPlan(2, -1)));
    render(<App />);
    await screen.findByText('Synchronisiert');
    expect(rpc).not.toHaveBeenCalled();
    expect(cache().plan.every(p => !p.done)).toBe(true);
  });
});
