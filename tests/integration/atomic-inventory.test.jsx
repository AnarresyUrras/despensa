import { fillCookingCompletion } from '../cookingCompletion.jsx';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient }));
// Keep the real review/preparation and App wiring; replace only hardware/OCR.
vi.mock('../../src/features/receipts/ReceiptCapture.jsx', () => ({
  ReceiptCapture: ({ onComplete }) => <button onClick={() => onComplete(new File(['fixture'], 'receipt.jpg', { type: 'image/jpeg' }))}>Test receipt photo</button>
}));
vi.mock('../../src/services/receipts/ocrService.js', () => ({
  recognizeReceipt: vi.fn(async () => ({ text: 'REWE\n17.12.2026\n2 Stk x BOHNEN 2,98\nREIS 1,99\nSUMME 4,97', confidence: 90 }))
}));

const navigationButton = name => within(
  screen.getByRole('navigation', { name: 'Hauptnavigation' })
).getByRole('button', { name, exact: true });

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
const channel = { on: vi.fn(() => channel), subscribe: vi.fn(callback => { callback?.('SUBSCRIBED'); return channel; }) };
const itemUpsert = vi.fn(async () => ({ error: null }));
const rpc = vi.fn();
function pageFromRows(cursor, limit, order) {
  const data = rows.map((r, i) => ({ ...r, seq: r.seq ?? i + 1 }));
  if (order === 'id') data.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { data: data.filter(r => cursor === null || r.id > cursor).slice(0, Math.min(limit, 1000)), error: null };
}
const pageRead = vi.fn(async (cursor, limit, order) => pageFromRows(cursor, limit, order));
const client = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { user: { id: 'test-user', email: 'user@example.invalid' } } } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signOut: vi.fn(async () => ({ error: null }))
  },
  storage: { from: vi.fn(() => ({ createSignedUrls: vi.fn(async () => ({ data: [], error: null })) })) },
  rpc,
  from: vi.fn(table => {
    let cursor = null;
    let limit = 1000;
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      limit: vi.fn(n => { limit = n; return query; }),
      gt: vi.fn((_key, value) => { cursor = value; return query; }),
      order: vi.fn(order => pageRead(cursor, limit, order)),
      maybeSingle: vi.fn(async () => ({ data: table === 'household_members' ? { household_id: household.id, households: household } : null, error: null })),
      single: vi.fn(async () => ({ data: household, error: null })),
      in: vi.fn(async (_key, ids) => {
        const data = rows.filter(r => ids.includes(r.id));
        return { data, count: data.length, error: readError };
      }),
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
  pageRead.mockReset();
  pageRead.mockImplementation(async (cursor, limit, order) => pageFromRows(cursor, limit, order));
  rpc.mockReset();
  rpc.mockImplementation(async (_name, request) => ({ data: applyServerAdjustment(request), error: null }));
  itemUpsert.mockReset();
  itemUpsert.mockResolvedValue({ error: null });
  readError = null;
  rows = [...categories.map(c => row('cat', c)), row('meal', { ...meal }), row('stock', { ...stock })];
});

async function openTab(name) {
  let view;
  await act(async () => {
    view = render(<App />);
  });

  await screen.findByText('Synchronisiert', { selector: 'header span' });
  fireEvent.click(navigationButton(name));
  for (const toggle of document.querySelectorAll('.inventory-location-toggle[aria-expanded="false"]:not(:disabled)')) fireEvent.click(toggle);
  for (const summary of document.querySelectorAll('.freezer-inventory-section > details:not([open]) > summary')) fireEvent.click(summary);
  for (const summary of document.querySelectorAll('.freezer-inventory-column[data-empty="false"] > details:not([open]) > summary')) fireEvent.click(summary);
  return view;
}

const retryButton = () => screen.findByRole('button', { name: 'Bestandsänderung erneut versuchen' });

describe('DB-03: atomic inventory UI', () => {
  test('sends a stock delta and recalculates shopping without upserting inventory or history', async () => {
    await openTab('Vorrat');
    fireEvent.click(screen.getByTitle('Geschlossene Packung verbrauchen'));
    await waitFor(() => expect(cache().stock[0].closed).toBe(1));
    expect(cache().shopping).toEqual([]);

    fireEvent.click(navigationButton('Einkaufsliste'));

    expect(await screen.findByText(stock.name, {
      selector: ".item-row b"
    })).toBeTruthy();

    expect(screen.getByText("Mindestbestand", {
      selector: "span"
    })).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith('adjust_inventory_quantity', {
      p_household_id: household.id, p_operation_id: expect.any(String),
      p_item_id: stock.id, p_quantity: 'closed', p_delta: -1
    });
    expect(cache().freezerLog).toHaveLength(1);
    expect(itemUpsert).not.toHaveBeenCalled();
  });

  test('retries a lost response using the original UUID and reads current portions, not the historical receipt', async () => {
    let receipt;
    rpc.mockImplementationOnce(async (_name, request) => {
      receipt = applyServerAdjustment(request);
      return { data: null, error: { message: 'Simulated lost response' } };
    });
    rpc.mockImplementationOnce(async () => ({ data: { ...receipt, replayed: true }, error: null }));
    await openTab('Gefrierschrank');
    fireEvent.click(screen.getByRole('button', { name: 'Details: Fictional stew' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Details: Fictional stew' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Details: Fictional stew' }));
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
    await act(async () => { render(<App />); });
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
    await act(async () => { render(<App />); });
    await screen.findByText(/3 Portion\(en\) fehlten/);
    expect(cache().plan[0].done).toBe(true);
    expect(cache().freezerMeals[0].portions).toBe(0);
    expect(cache().freezerLog).toHaveLength(1);
    expect(cache().freezerLog[0].qty).toBe(9);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('complete_meal_plan', {
      p_household_id: household.id, p_plan_id: plan.id
    });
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
    await act(async () => { render(<App />); });
    await screen.findByText(/Essensplan konnte nicht abgeglichen werden/);
    expect(cache().plan[0].done).toBe(false);
    // Another device subsequently consumes a portion.
    rows = rows.map(r => r.id === meal.id ? row('meal', { ...r.data, portions: 6 }) : r);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    try {
      await act(async () => { fireEvent(document, new Event('visibilitychange')); });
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
    await act(async () => { render(<App />); });
    await screen.findByText('Synchronisiert', { selector: 'header span' });
    expect(rpc).not.toHaveBeenCalled();
    expect(cache().plan.every(p => !p.done)).toBe(true);
  });
});

function workflowReceipt(action, records, used = [], missing = []) {
  return { action, records: records.map(({ id, kind }) => ({ id, kind })), used, missing, replayed: false };
}

function workflowMovement(request, item, kind, delta, index = 1) {
  return row('log', {
    id: 'workflow:' + request.p_operation_id + ':' + index, ts: new Date().toISOString(),
    scope: kind === 'meal' ? 'freezer' : 'stock', type: delta > 0 ? 'in' : 'out',
    qty: Math.abs(delta), count: 1, name: item.name, location: item.location,
    unit: kind === 'meal' ? 'Portionen' : item.unit, note: 'Fixture', by: 'user'
  });
}

describe('DB-03: atomic cooking and purchases', () => {
  const cook = { id: 'cook:1', slot: 1, mealId: meal.id, name: meal.name, instanceId: 'fixture-cook' };
  const observation = { date: '2026-01-01', price: 2, size: 500, shop: 'Rewe' };
  const product = { id: 'test-product', name: stock.name, defaultLocation: stock.location, unit: 'g', packSize: 250,
    usualPrice: 2, bestPrice: 1, targetPrice: 1, priceHistory: [observation] };

  test('completes cooking in one RPC and reconciles portions, ingredients, movements and the deleted slot', async () => {
    rows.push(row('cook', cook));
    rows = rows.map(r => r.id === meal.id ? row('meal', { ...r.data, ingredients: [{ stockId: stock.id, name: stock.name, qty: 1 }] }) : r);
    rpc.mockImplementationOnce(async (_action, request) => {
      const updatedMeal = row('meal', { ...rows.find(r => r.id === meal.id).data, portions: 12, small: 1 });
      const updatedStock = row('stock', { ...stock, closed: 1 });
      const moves = [workflowMovement(request, meal, 'meal', 3), workflowMovement(request, stock, 'stock', -1, 2)];
      rows = rows.filter(r => ![meal.id, stock.id, cook.id].includes(r.id)).concat(updatedMeal, updatedStock, moves);
      return { data: workflowReceipt('complete_cooking', [updatedMeal, updatedStock, row('cook', cook), ...moves], [stock.name + ' ×1']), error: null };
    });
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue(null);
    try {
      await openTab('Übersicht');
      fireEvent.click(screen.getByRole('button', { name: 'Gekocht', exact: true }));
      fillCookingCompletion(2, 1);
      expect(prompt).not.toHaveBeenCalled();
      await waitFor(() => expect(cache().cooks).toEqual([]));
      expect(cache().freezerMeals[0].portions).toBe(12);
      expect(cache().freezerMeals[0].small).toBe(1);
      expect(cache().stock[0].closed).toBe(1);
      expect(cache().freezerLog).toHaveLength(2);
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith('complete_cooking', {
        p_household_id: household.id, p_operation_id: expect.any(String),
        p_payload: { cook, medium: 2, small: 1 }
      });
      expect(itemUpsert).not.toHaveBeenCalled();
    } finally { prompt.mockRestore(); }
  });

  test('retries a catalog purchase with the same UUID without repeating the expense or stock increment', async () => {
    rows.push(row('catalog', product));
    let receipt;
    rpc.mockImplementationOnce(async (_action, request) => {
      const updatedStock = row('stock', { ...stock, closed: 4 });
      const purchase = row('purchase', { id: 'purchase:' + request.p_operation_id, date: '2026-01-01', shop: 'Rewe', name: stock.name, qty: 2, price: 1, usual: 2, saving: 2 });
      const movement = workflowMovement(request, stock, 'stock', 2);
      rows = rows.filter(r => r.id !== stock.id).concat(updatedStock, purchase, movement);
      receipt = workflowReceipt('register_purchase', [updatedStock, purchase, movement]);
      return { data: null, error: { message: 'Simulated lost purchase response' } };
    });
    rpc.mockImplementationOnce(async () => ({ data: { ...receipt, replayed: true }, error: null }));
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('2');
    try {
      await openTab('Angebote');
      const button = screen.getAllByTitle('Gekauft: Ausgabe erfassen und zum Vorrat hinzufügen (letzter Preis)').find(b => !b.disabled);
      fireEvent.click(button);
      const retry = await retryButton();
      expect(cache().purchases).toHaveLength(0);
      rows = rows.map(r => r.id === stock.id ? row('stock', { ...r.data, closed: 5 }) : r);
      fireEvent.click(retry);
      await waitFor(() => expect(cache().purchases).toHaveLength(1));
      expect(cache().stock[0].closed).toBe(5);
      expect(cache().freezerLog).toHaveLength(1);
      expect(rpc).toHaveBeenCalledTimes(2);
      expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
      expect(rpc).toHaveBeenCalledWith('register_purchase', {
        p_household_id: household.id, p_operation_id: expect.any(String),
        p_payload: { productId: product.id, shop: 'Rewe', qty: 2, observation }
      });
      expect(itemUpsert).not.toHaveBeenCalled();
    } finally { prompt.mockRestore(); }
  });

  test('checking a cloud requirement persists only the user decision', async () => {
    rows = rows.map(r => r.id === stock.id
      ? row('stock', { ...stock, closed: 0 })
      : r);

    const shopping = {
      id: 'auto:' + stock.id,
      stockId: stock.id,
      name: stock.name,
      done: false,
      qty: 2,
      auto: true,
      note: 'Mindestbestand'
    };

    rows.push(row('shopping', shopping));

    await openTab('Einkaufsliste');

    fireEvent.click(
      screen.getByText('2\u00d7 ' + stock.name)
        .closest('.item-row')
        .querySelector('button.check')
    );

    await waitFor(() => {
      expect(cache().shopping.some(
        x => x.checkedFor === shopping.id
      )).toBe(true);
    });

    expect(rpc).not.toHaveBeenCalled();
    expect(cache().stock[0].closed).toBe(0);
    expect(cache().freezerLog).toEqual([]);

    expect(itemUpsert.mock.calls.flatMap(call => call[0]))
      .toEqual([
        expect.objectContaining({
          kind: 'shopping',
          id: 'check:' + shopping.id
        })
      ]);
  });

function prepareShoppingShortage() {
    rows = rows.map(record =>
      record.id === stock.id
        ? row('stock', { ...stock, min: 4 })
        : record
    );
  }

  function applyShoppingPurchase(request) {
    const updatedStock = row('stock', {
      ...stock,
      min: 4,
      closed: 4
    });

    const movement = workflowMovement(request, stock, 'stock', request.p_payload.packages);
    rows = rows.filter(record => record.id !== stock.id)
      .concat(updatedStock, movement);
    return {
      ...workflowReceipt('confirm_reviewed_shopping_purchase', [updatedStock,
        { id: 'auto:' + stock.id, kind: 'shopping' }, { id: 'check:auto:' + stock.id, kind: 'shopping' }, movement]),
      addedPackages: 2, remainingQuantity: 0
    };
  }

  function confirmReviewedPurchase() {
    fireEvent.click(screen.getByRole('button', { name: 'Kauf erfassen' }));
    fireEvent.change(screen.getByLabelText(/Gekaufte Einheiten/), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));
  }

  test('confirms a derived requirement without materializing a shopping row', async () => {
    prepareShoppingShortage();

    rpc.mockImplementationOnce(async (_action, request) => ({
      data: applyShoppingPurchase(request),
      error: null
    }));

    await openTab('Einkaufsliste');

    expect(cache().shopping).toEqual([]);

    confirmReviewedPurchase();

    await waitFor(() => {
      expect(cache().stock[0].closed).toBe(4);
      expect(cache().shopping).toEqual([]);
    });

    expect(cache().freezerLog).toHaveLength(1);

    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'confirm_reviewed_shopping_purchase',
      {
        p_household_id: household.id,
        p_operation_id: expect.any(String),
        p_payload: {
          shopping: { id: 'auto:' + stock.id, name: stock.name, qty: 2, unit: 'Packungen', done: false,
            automatic: true, stockId: stock.id },
          target: { stockId: stock.id, name: stock.name, locationId: 'cat:schrank-1', unit: 'Packungen',
            packSize: null, packUnit: null, expiry: '' },
          packages: 2
        }
      }
    );

    expect(itemUpsert).not.toHaveBeenCalled();

    expect(screen.queryByRole('button', {
      name: 'Kauf erfassen'
    })).toBeNull();
  });

  test('retries a lost shopping purchase response without duplicating inventory or history', async () => {
    prepareShoppingShortage();

    let receipt;

    rpc.mockImplementationOnce(async (_action, request) => {
      receipt = applyShoppingPurchase(request);

      return {
        data: null,
        error: { message: 'Simulated lost shopping purchase response' }
      };
    });

    rpc.mockImplementationOnce(async () => ({
      data: { ...receipt, replayed: true },
      error: null
    }));

    await openTab('Einkaufsliste');

    confirmReviewedPurchase();

    const retry = await retryButton();

    expect(cache().stock[0].closed).toBe(2);
    expect(cache().shopping).toEqual([]);
    expect(cache().freezerLog).toEqual([]);

    // A subsequent consumption changes the current server stock.
    rows = rows.map(record =>
      record.id === stock.id
        ? row('stock', { ...record.data, closed: 3 })
        : record
    );

    fireEvent.click(retry);

    await waitFor(() => {
      expect(cache().stock[0].closed).toBe(3);
      expect(cache().shopping).toEqual([]);
    });

    expect(cache().freezerLog).toHaveLength(1);

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);

    expect(itemUpsert).not.toHaveBeenCalled();

    // The remaining shortage is calculated from current stock.
    expect(screen.getByRole('button', {
      name: 'Kauf erfassen'
    })).toBeTruthy();
  });

  test('preserves the original purchase UUID after an uncertain submission followed by a rejection', async () => {
    prepareShoppingShortage();
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Response unavailable' } });
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'Conflict after uncertain response' } });
    await openTab('Einkaufsliste');
    confirmReviewedPurchase();
    fireEvent.click(await retryButton());
    await screen.findByText(/Conflict after uncertain response/);
    expect(await retryButton()).toBeTruthy();
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(cache().stock[0].closed).toBe(2);
    expect(cache().freezerLog).toEqual([]);
  });

  test('rejects a stale shopping purchase without changing the confirmed snapshot', async () => {
    prepareShoppingShortage();

    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: 'PT409',
        message: 'Stock changed; review the shopping requirement'
      }
    });

    await openTab('Einkaufsliste');

    confirmReviewedPurchase();

    await screen.findByText(/Stock changed; review the shopping requirement/);

    expect(cache().stock[0].closed).toBe(2);
    expect(cache().shopping).toEqual([]);
    expect(cache().freezerLog).toEqual([]);

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(itemUpsert).not.toHaveBeenCalled();

    expect(screen.queryByRole('button', {
      name: 'Bestands\u00e4nderung erneut versuchen'
    })).toBeNull();
  });
});


describe('DB-03: remaining inventory entry points', () => {
  test('recooks an empty recipe using one workflow instead of absolute writes', async () => {
    rows = rows.map(r => r.id === meal.id ? row('meal', { ...meal, portions: 0 }) : r);
    rpc.mockImplementationOnce(async (_name, request) => {
      const updatedMeal = row('meal', { ...meal, portions: 4, small: 1 });
      const movement = workflowMovement(request, meal, 'meal', 4);
      rows = rows.filter(r => r.id !== meal.id).concat(updatedMeal, movement);
      return { data: workflowReceipt('recook_meal', [updatedMeal, movement]), error: null };
    });
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue(null);
    try {
      await openTab('Gefrierschrank');
      fireEvent.click(screen.getByRole('button', { name: 'Details: Fictional stew' }));
      fireEvent.click(screen.getByRole('button', { name: 'Neu gekocht' }));
      fillCookingCompletion(3, 1);
      expect(prompt).not.toHaveBeenCalled();
      await waitFor(() => expect(cache().freezerMeals[0].portions).toBe(4));
      expect(cache().freezerMeals[0].small).toBe(1);
      expect(rpc).toHaveBeenCalledWith('recook_meal', { p_household_id: household.id,
        p_operation_id: expect.any(String), p_payload: { mealId: meal.id, medium: 3, small: 1 } });
      expect(itemUpsert).not.toHaveBeenCalled();
    } finally { prompt.mockRestore(); }
  });

  test('manual edits send the opening quantity and reject concurrent changes without overwriting them', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'Stock changed; reopen the edit form' } });
    await openTab('Vorrat');
    fireEvent.click(screen.getByRole('button', { name: 'Fictional product Aktionen' }));
    fireEvent.click(screen.getByTitle('Bearbeiten'));
    fireEvent.change(screen.getByLabelText('Geschlossene Packungen'), { target: { value: '5' } });
    const changed = row('stock', { ...stock, closed: 1 });
    rows = rows.map(r => r.id === stock.id ? changed : r);
    const onChange = channel.on.mock.calls.find(([, filter]) => filter.event === '*')[2];
    await act(async () => onChange({ eventType: 'UPDATE', new: { ...changed, household_id: household.id, client: null } }));
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await screen.findByText(/Bestandsänderung abgelehnt/);
    expect(rpc).toHaveBeenCalledWith('edit_inventory_item', { p_household_id: household.id,
      p_operation_id: expect.any(String), p_payload: expect.objectContaining({
        kind: 'stock', id: stock.id, expected: expect.objectContaining({ closed: 2, opened: 0 }),
        changes: expect.objectContaining({ closed: 5 })
      }) });
    expect(cache().stock[0].closed).toBe(1);
    expect(screen.getByLabelText('Geschlossene Packungen').value).toBe('5');
    expect(itemUpsert).not.toHaveBeenCalled();
  });

  test('creates a cooked meal through the workflow, preserving the selected preparation date', async () => {
    rpc.mockImplementationOnce(async (_name, request) => {
      const created = row('meal', request.p_payload.meal);
      const movement = workflowMovement(request, created.data, 'meal', created.data.portions);
      rows.push(created, movement);
      return { data: workflowReceipt('create_cooked_meal', [created, movement]), error: null };
    });
    await openTab('Gefrierschrank');
    fireEvent.click(screen.getByRole('button', { name: 'Zubereitung erfassen' }));
    fireEvent.change(screen.getByPlaceholderText('z. B. Linseneintopf'), { target: { value: 'Fictional new meal' } });
    fireEvent.change(screen.getByLabelText('Zubereitungsdatum'), { target: { value: '2026-01-02' } });
    fireEvent.change(screen.getByLabelText('Portionen M (normal)'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Portionen S (klein)'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gericht speichern' }));
    await waitFor(() => expect(cache().freezerMeals.find(x => x.name === 'Fictional new meal')).toMatchObject({ portions: 3, small: 1, date: '2026-01-02' }));
    expect(rpc).toHaveBeenCalledWith('create_cooked_meal', expect.objectContaining({
      p_payload: { meal: expect.objectContaining({ name: 'Fictional new meal', portions: 3, small: 1, date: '2026-01-02' }) }
    }));
    expect(itemUpsert).not.toHaveBeenCalled();
  });

  test('adding catalog stock delegates matching to the database', async () => {
    const product = { id: 'test-catalog', name: stock.name, defaultLocation: stock.location, unit: 'g', packSize: 250,
      usualPrice: 2, bestPrice: 1, targetPrice: 1, priceHistory: [] };
    rows.push(row('catalog', product));
    rpc.mockImplementationOnce(async (_name, request) => {
      const updatedStock = row('stock', { ...stock, closed: 3 });
      const movement = workflowMovement(request, stock, 'stock', 1);
      rows = rows.filter(r => r.id !== stock.id).concat(updatedStock, movement);
      return { data: workflowReceipt('add_catalog_stock', [updatedStock, movement]), error: null };
    });
    await openTab('Angebote');
    fireEvent.click(screen.getByRole('button', { name: '1 zum Vorrat' }));
    await waitFor(() => expect(cache().stock[0].closed).toBe(3));
    expect(rpc).toHaveBeenCalledWith('add_catalog_stock', { p_household_id: household.id,
      p_operation_id: expect.any(String), p_payload: { productId: product.id } });
    expect(itemUpsert).not.toHaveBeenCalled();
  });
});

describe('BUG-143: reviewed receipt checkout through App and confirmed cloud rows', () => {
  const beans = { id: 'beans', name: 'BOHNEN', location: 'Schrank 1', unit: 'Dosen', closed: 1, opened: 0, min: 0, packSize: 400, packUnit: 'g' };
  const request = { id: 'physical-manual:["bohnen","g"]', name: 'BOHNEN', qty: 1600, unit: 'g', done: false };
  function prepareFixture() {
    rows = [...categories.map(c => row('cat', c)), row('stock', beans),
      row('meal', { ...meal, name: 'Bean stew', portions: 0, recipeIngredients: [{ name: 'BOHNEN', qty: 2000, unit: 'g' }] }),
      row('cook', { id: 'cook:1', slot: 1, mealId: meal.id }), row('shopping', request)];
  }

  async function reviewReceipt() {
    const view = await openTab('Übersicht');
    expect(screen.getByRole('button', { name: 'Fehlende Zutaten (1)' })).toBeTruthy();
    fireEvent.click(navigationButton('Einkaufsliste'));
    fireEvent.click(screen.getByRole('button', { name: 'Kassenbon scannen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Test receipt photo' }));
    await screen.findByRole('heading', { name: 'Kassenbon prüfen' });
    const first = within(screen.getByRole('group', { name: 'Position 1' }));
    const second = within(screen.getByRole('group', { name: 'Position 2' }));
    expect(first.getByLabelText('Einkaufsliste').value).toBe(request.id);
    expect(first.getByLabelText('Produkt im Vorrat').value).toBe(beans.id);
    fireEvent.change(first.getByLabelText('Erfassen als'), { target: { value: 'stock' } });
    fireEvent.change(first.getByLabelText('Gekaufte Bestandseinheiten (Dosen)'), { target: { value: '4' } });
    fireEvent.change(second.getByLabelText('Erfassen als'), { target: { value: 'stock' } });
    fireEvent.change(second.getByLabelText('Lagerort'), { target: { value: categories[0].id } });
    fireEvent.change(second.getByLabelText('Gekaufte Bestandseinheiten (Packungen)'), { target: { value: '1' } });
    return { confirm: screen.getByRole('button', { name: 'Einkauf bestätigen' }), view };
  }

  // Model only the authoritative rows returned by the DB; the real mutation,
  // transaction and permissions are separately covered by the SQL fixture.
  function applyReceipt(input) {
    const id = input.p_operation_id;
    const updated = row('stock', { ...beans, closed: 5 });
    const rice = row('stock', { id: 'reviewed-stock:' + id + ':2', name: 'REIS', location: 'Schrank 1', unit: 'Packungen',
      closed: 1, opened: 0, packSize: null, packUnit: null, min: 0 });
    const purchase = row('purchase', { id: 'receipt:' + id, date: '2026-12-17', shop: 'REWE', name: 'Kassenbon', qty: 1, price: 4.97, receiptFingerprint: 'a'.repeat(32) });
    const newRows = [updated, rice, purchase, workflowMovement(input, updated.data, 'stock', 4),
      workflowMovement(input, rice.data, 'stock', 1, 2)];
    rows = rows.filter(r => r.id !== beans.id && r.id !== request.id).concat(newRows);
    return { ...workflowReceipt('register_reviewed_receipt_purchase', [...newRows, { id: request.id, kind: 'shopping' }]),
      receiptFingerprint: 'a'.repeat(32), lineResults: [{ line: 1, addedPackages: 4, remainingQuantity: 0 }, { line: 2, addedPackages: 1, remainingQuantity: null }] };
  }

  test('confirms receipt, removes only the bought request, resolves recipe availability and reloads confirmed inventory', async () => {
    prepareFixture();
    rpc.mockImplementationOnce(async (action, input) => {
      expect(action).toBe('register_reviewed_receipt_purchase');
      expect(input.p_payload.items).toMatchObject([
        { destination: 'stock', target: { stockId: beans.id }, shopping: { id: request.id }, packages: 4 },
        { destination: 'stock', target: { stockId: null, locationId: categories[0].id }, shopping: null, packages: 1 }
      ]);
      return { data: applyReceipt(input), error: null };
    });
    const { confirm, view } = await reviewReceipt();
    fireEvent.click(confirm);
    await screen.findByText('Einkauf erfolgreich erfasst!');
    expect(cache().stock.find(item => item.id === beans.id).closed).toBe(5);
    expect(cache().stock.find(item => item.name === 'REIS').closed).toBe(1);
    expect(cache().shopping).toEqual([]);
    expect(cache().purchases).toHaveLength(1);
    expect(cache().freezerLog).toHaveLength(2);
    expect(cache().catalog).toEqual([]);
    expect(itemUpsert).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Foto verwerfen' }));
    fireEvent.click(navigationButton('Übersicht'));
    expect(screen.queryByRole('button', { name: 'Fehlende Zutaten (1)' })).toBeNull();
    view.unmount();
    await openTab('Übersicht');
    expect(cache().stock.find(item => item.id === beans.id).closed).toBe(5);
    expect(cache().purchases).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Fehlende Zutaten (1)' })).toBeNull();
  });

  test('after a lost receipt response, retries the immutable operation then reconciles current stock', async () => {
    prepareFixture();
    let result;
    rpc.mockImplementationOnce(async (_action, input) => {
      result = applyReceipt(input);
      return { data: null, error: { message: 'Simulated lost receipt response' } };
    });
    rpc.mockImplementationOnce(async () => ({ data: { ...result, replayed: true }, error: null }));
    fireEvent.click((await reviewReceipt()).confirm);
    await within(screen.getByRole('dialog')).findByText(/Simulated lost receipt response/);
    expect(cache().stock.find(item => item.id === beans.id).closed).toBe(1);
    expect(cache().purchases).toEqual([]);
    expect(screen.queryByText('Einkauf erfolgreich erfasst!')).toBeNull();
    rows = rows.map(r => r.id === beans.id ? row('stock', { ...r.data, closed: 4 }) : r);
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt synchronisieren' }));
    await screen.findByText('Einkauf erfolgreich erfasst!');
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(cache().stock.find(item => item.id === beans.id).closed).toBe(4);
    expect(cache().purchases).toHaveLength(1);
    expect(cache().freezerLog).toHaveLength(2);
    expect(itemUpsert).not.toHaveBeenCalled();
  });
});

test('BUG-143: a cloud recipe shortage becomes actual stock by two reviewed manual purchases', async () => {
  const entry = { id: 'physical-manual:["beans","g"]', name: 'Beans', qty: 2000, unit: 'g', done: false };
  rows = [...categories.map(c => row('cat', c)),
    row('meal', { ...meal, name: 'Bean stew', portions: 0, recipeIngredients: [{ name: 'Beans', qty: 2000, unit: 'g' }] }),
    row('cook', { id: 'cook:1', slot: 1, mealId: meal.id })];
  itemUpsert.mockImplementationOnce(async input => {
    rows.push(...input);
    return { error: null };
  });
  const view = await openTab('Übersicht');
  fireEvent.click(screen.getByRole('button', { name: 'Fehlende Zutaten (1)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Zur Einkaufsliste (1)' }));
  await waitFor(() => expect(cache().shopping).toContainEqual(expect.objectContaining(entry)));
  fireEvent.click(navigationButton('Einkaufsliste'));
  fireEvent.click(screen.getByRole('button', { name: 'Kauf erfassen' }));
  const form = () => within(screen.getByRole('form', { name: 'Manuellen Einkauf erfassen' }));
  fireEvent.change(form().getByLabelText('Produkt im Vorrat'), { target: { value: 'new' } });
  fireEvent.change(form().getByLabelText('Lagerort'), { target: { value: categories[0].id } });
  fireEvent.change(form().getByLabelText('Bestandseinheit'), { target: { value: 'Dosen' } });
  fireEvent.change(form().getByLabelText('Füllmenge je Einheit'), { target: { value: '400' } });
  fireEvent.change(form().getByLabelText('Füllmengeneinheit'), { target: { value: 'g' } });
  fireEvent.change(form().getByLabelText(/Gekaufte Einheiten/), { target: { value: '2' } });
  expect(form().getByRole('status').textContent).toContain('1200 g');

  let acquired;
  rpc.mockImplementationOnce(async (action, input) => {
    expect(action).toBe('confirm_reviewed_shopping_purchase');
    expect(input.p_payload).toMatchObject({ shopping: entry, packages: 2, target: { stockId: null, packSize: 400, packUnit: 'g', locationId: categories[0].id } });
    acquired = { id: 'reviewed-stock:' + input.p_operation_id, name: 'Beans', closed: 2, opened: 0, min: 0,
      location: 'Schrank 1', unit: 'Dosen', packSize: 400, packUnit: 'g', expiry: '' };
    const movement = workflowMovement(input, acquired, 'stock', 2);
    const residual = row('shopping', { ...entry, qty: 1200 });
    rows = rows.filter(r => r.id !== entry.id).concat(row('stock', acquired), movement, residual);
    return { data: { ...workflowReceipt(action, [row('stock', acquired), movement, residual]), addedPackages: 2, remainingQuantity: 1200 }, error: null };
  });
  fireEvent.click(form().getByRole('button', { name: 'Einkauf bestätigen' }));
  await waitFor(() => expect(cache().shopping[0].qty).toBe(1200));
  expect(cache().stock[0]).toMatchObject({ closed: 2, packSize: 400 });
  fireEvent.click(navigationButton('Übersicht'));
  fireEvent.click(screen.getByRole('button', { name: 'Fehlende Zutaten (1)' }));
  expect(screen.getByText('1200 g')).toBeTruthy();
  fireEvent.click(navigationButton('Einkaufsliste'));
  fireEvent.click(screen.getByRole('button', { name: 'Kauf erfassen' }));
  fireEvent.change(form().getByLabelText('Produkt im Vorrat'), { target: { value: acquired.id } });
  fireEvent.change(form().getByLabelText(/Gekaufte Einheiten/), { target: { value: '3' } });
  rpc.mockImplementationOnce(async (action, input) => {
    expect(input.p_payload).toMatchObject({ shopping: { ...entry, qty: 1200 }, packages: 3, target: { stockId: acquired.id } });
    const updated = row('stock', { ...acquired, closed: 5 });
    const movement = workflowMovement(input, acquired, 'stock', 3);
    rows = rows.filter(r => r.id !== entry.id && r.id !== acquired.id).concat(updated, movement);
    return { data: { ...workflowReceipt(action, [updated, movement, { id: entry.id, kind: 'shopping' }]), addedPackages: 3, remainingQuantity: 0 }, error: null };
  });
  fireEvent.click(form().getByRole('button', { name: 'Einkauf bestätigen' }));
  await waitFor(() => expect(cache().stock[0].closed).toBe(5));
  expect(cache().stock[0].id).toBe(acquired.id);
  expect(cache().shopping).toEqual([]);
  expect(cache().purchases).toEqual([]);
  expect(cache().freezerLog).toHaveLength(2);
  // Only the explicit "add to shopping list" action used an ordinary upsert.
  // Both inventory credits and removal happened entirely through the RPC.
  expect(itemUpsert).toHaveBeenCalledTimes(1);
  fireEvent.click(navigationButton('Übersicht'));
  expect(screen.queryByRole('button', { name: 'Fehlende Zutaten (1)' })).toBeNull();
  view.unmount();
  await openTab('Übersicht');
  expect(cache().stock[0].closed).toBe(5);
  expect(screen.queryByRole('button', { name: 'Fehlende Zutaten (1)' })).toBeNull();
});

describe('Explicit recipe-to-stock assignment', () => {
  const ingredient = { name: 'Rinderhack oder gemischtes Hackfleisch', qty: 500, unit: 'g' };
  const existingMeal = { ...meal, name: 'Nudelsoße', recipeIngredients: [ingredient] };
  const currentStock = { ...stock, name: 'Gemischtes Hackfleisch', packSize: 500, packUnit: 'g' };

  async function openAssignment() {
    rows = [...categories.map(c => row('cat', c)), row('meal', existingMeal), row('stock', currentStock),
      row('cook', { id: 'cook:1', slot: 1, mealId: meal.id })];
    await openTab('Übersicht');
    fireEvent.click(screen.getByRole('button', { name: 'Fehlende Zutaten (1)' }));
    fireEvent.click(screen.getByRole('button', { name: /Aus Vorrat auswählen.*Nudelsoße/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Vorratsprodukt' }), { target: { value: stock.id } });
  }

  test('saves only the recipe ingredient array through the guarded meal edit and updates confirmed availability', async () => {
    await openAssignment();
    const next = [{ ...ingredient, stockId: currentStock.id }];
    rpc.mockImplementationOnce(async (_action, request) => {
      const updated = row('meal', { ...existingMeal, recipeIngredients: request.p_payload.changes.recipeIngredients });
      rows = rows.map(r => r.id === meal.id ? updated : r);
      return { data: workflowReceipt('edit_inventory_item', [updated]), error: null };
    });
    fireEvent.click(screen.getByRole('button', { name: 'Zuordnung speichern' }));
    await screen.findByText('Alle Zutaten vorhanden');
    expect(rpc).toHaveBeenCalledExactlyOnceWith('edit_inventory_item', {
      p_household_id: household.id, p_operation_id: expect.any(String),
      p_payload: { kind: 'meal', id: meal.id, expected: { portions: meal.portions, small: 0, recipeIngredients: [ingredient] },
        changes: { recipeIngredients: next } }
    });
    expect(cache().freezerMeals[0].recipeIngredients).toEqual(next);
    expect(cache().stock[0].closed).toBe(stock.closed);
    expect(cache().freezerLog).toEqual([]);
    expect(itemUpsert).not.toHaveBeenCalled();
  });

  test('does not replace a recipe line edited in another session while the picker was open', async () => {
    await openAssignment();
    const changed = row('meal', { ...existingMeal, recipeIngredients: [{ ...ingredient, qty: 750 }] });
    rows = rows.map(r => r.id === meal.id ? changed : r);
    const onChange = channel.on.mock.calls.find(([, filter]) => filter.event === '*')[2];
    await act(async () => onChange({ eventType: 'UPDATE', new: { ...changed, household_id: household.id, client: null } }));
    fireEvent.click(screen.getByRole('button', { name: 'Zuordnung speichern' }));
    await screen.findByText('Das Rezept wurde geändert. Bitte öffne die Zuordnung erneut.');
    expect(rpc).not.toHaveBeenCalled();
    expect(cache().freezerMeals[0].recipeIngredients).toEqual([{ ...ingredient, qty: 750 }]);
    expect(cache().stock[0].closed).toBe(stock.closed);
  });
});
