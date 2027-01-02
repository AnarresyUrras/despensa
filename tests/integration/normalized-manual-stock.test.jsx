import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { InventoryView } from '../../src/features/inventory/InventoryView.jsx';
import { createInventoryActions } from '../../src/features/inventory/inventoryActions.js';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';
import { IDBFactory } from 'fake-indexeddb';
import { OutboxReview } from '../../src/features/sync/OutboxReview.jsx';
import { createInventoryOutboxDraft, createOutboxScope } from '../../src/services/outbox/operationContract.js';
import { openOutboxRepository } from '../../src/services/outbox/outboxRepository.js';
import { createOutboxWorker } from '../../src/services/outbox/outboxWorker.js';
import { STOCK_FREEZER_OPTION } from '../../src/domain/stockFreezerPlacement.js';

const location = { id: 'loc-10000000-0000-4000-8000-000000000001', name: 'Vorrat' };
const freezer = createFreezerLayout({ name: 'Test-TK', levels: 1, rows: 1, columns: 1 });
const box = freezer.compartments[0];

const secondLocation = { id: 'loc-10000000-0000-4000-8000-000000000002', name: 'Different canonical name' };
const kitchenLocations = [location, secondLocation];
const furniture = (id, name, x, locationId, type = 'upper-cabinet') => ({ id, name, type, color: '#E3EDDF', x, y: 0, width: 4, height: 4, locationId });
const kitchenLayout = { id: 'kitchen-layout:fictional', walls: [
  { id: 'wall:a', name: 'Wand A', width: 20, height: 10, furniture: [
    furniture('f:a', 'Map cabinet', 0, secondLocation.id), furniture('f:stale', 'Stale cabinet', 4, 'loc-missing'),
    furniture('f:unmapped', 'Unmapped cabinet', 8, null)
  ] },
  { id: 'wall:b', name: 'Wand B', width: 20, height: 10, furniture: [furniture('f:b', 'Other cabinet', 0, location.id)] }
] };

function Harness({ run, onStockSaved, kitchen = false }) {
  const locations = kitchen ? kitchenLocations : [location];
  const [stockForm, setStockForm] = useState({
    name: '', locationId: location.id, unit: 'Beutel', closed: '2', opened: '0',
    min: '0', expiry: '', ean: '', packSize: '', packUnit: ''
  });
  const [showStockForm, setShowStockForm] = useState(false);
  const { addStock } = createInventoryActions({
    supabase: {}, stockForm, setStockForm, setShowStockForm, setScanned: () => {}, setMessage: () => {},
    dataRef: { current: { storageVersion: 2, locations, freezerLayouts: [freezer] } },
    runInventoryWorkflow: run, onStockSaved
  });
  return <InventoryView stockView="stock" searchBox={() => null} stockCount={0} stockGroups={kitchen ? locations.map(cat => ({ cat, items: [] })) : []}
    locations={locations} kitchenLayout={kitchen ? kitchenLayout : undefined} isEditing={() => false} normalizedFreezerLayouts={[freezer]} onMoveStockToFreezer={() => {}}
    {...{ showStockForm, setShowStockForm, stockForm, setStockForm, addStock }}/>;
}

test('the v2 manual Vorrat form sends the actual box selected on the TK map', () => {
  const run = vi.fn(() => true);
  render(<Harness run={run}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
  const form = within(screen.getByRole('form', { name: 'Produkt manuell hinzufügen' }));
  fireEvent.change(form.getByLabelText('Produkt'), { target: { value: 'TK-Erbsen' } });
  fireEvent.change(form.getByLabelText('Lagerort'), { target: { value: STOCK_FREEZER_OPTION } });
  fireEvent.click(form.getByRole('button', { name: 'Im Bestand speichern' }));
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole('button', { name: `Box auswählen: ${box.name}` }));
  fireEvent.click(form.getByRole('button', { name: 'Im Bestand speichern' }));
  expect(run).toHaveBeenCalledExactlyOnceWith('create_normalized_manual_stock', expect.objectContaining({
    name: 'TK-Erbsen', locationId: null, freezerLayoutId: freezer.id, freezerBoxId: box.id,
    stockUnit: 'bags', closed: 2, opened: 0
  }), expect.any(Function));
});

test('the v2 first-product notification waits for confirmed successful stock creation', () => {
  const onStockSaved = vi.fn();
  const run = vi.fn(() => false);
  render(<Harness run={run} onStockSaved={onStockSaved}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
  const form = within(screen.getByRole('form', { name: 'Produkt manuell hinzufügen' }));
  fireEvent.change(form.getByLabelText('Produkt'), { target: { value: 'Fictional beans' } });
  fireEvent.click(form.getByRole('button', { name: 'Im Bestand speichern' }));
  expect(run).toHaveBeenCalledTimes(1);
  expect(onStockSaved).not.toHaveBeenCalled();
  expect(form.getByLabelText('Produkt').value).toBe('Fictional beans');

  // A submitted or queued operation alone cannot complete onboarding. The
  // production workflow calls this callback only after confirmed success.
  run.mockReturnValueOnce(true);
  fireEvent.click(form.getByRole('button', { name: 'Im Bestand speichern' }));
  expect(run).toHaveBeenCalledTimes(2);
  expect(onStockSaved).not.toHaveBeenCalled();
  act(() => run.mock.calls[1][2]());
  expect(onStockSaved).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('form', { name: 'Produkt manuell hinzufügen' })).toBeNull();
});


test.each([false, true])('manual kitchen selection preserves the draft and saves the real location (desktop=%s)', desktop => {
  vi.stubGlobal('matchMedia', query => ({ matches: desktop && query === '(min-width: 768px)',
    addEventListener() {}, removeEventListener() {} }));
  const run = vi.fn(() => true);
  render(<Harness run={run} kitchen/>);
  fireEvent.click(screen.getByRole('button', { name: 'Meine Küche', exact: true }));
  const plan = name => screen.getByRole('button', { name: new RegExp(`^Wand [AB] – ${name}:.*Plan`) });
  fireEvent.click(plan('Map cabinet')); // Closed form: never rewrite the draft.
  fireEvent.click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
  const form = within(screen.getByRole('form', { name: 'Produkt manuell hinzufügen' }));
  const destination = form.getByLabelText('Lagerort');
  expect(destination.value).toBe(location.id);
  fireEvent.change(form.getByLabelText('Produkt'), { target: { value: 'Fixture beans' } });
  fireEvent.change(destination, { target: { value: STOCK_FREEZER_OPTION } });
  fireEvent.click(form.getByRole('button', { name: `Box auswählen: ${box.name}` }));
  fireEvent.click(plan('Map cabinet'));
  expect(destination.value).toBe(secondLocation.id);
  expect(form.getByLabelText('Produkt').value).toBe('Fixture beans');
  expect(form.queryByRole('button', { name: `Box auswählen: ${box.name}` })).toBeNull();
  fireEvent.change(destination, { target: { value: location.id } });
  for (const name of ['Stale cabinet', 'Unmapped cabinet']) {
    fireEvent.click(plan(name));
    expect(destination.value).toBe(location.id);
  }
  fireEvent.click(screen.getByRole('button', { name: 'Wand B', exact: true }));
  expect(destination.value).toBe(location.id);
  fireEvent.click(screen.getByRole('button', { name: 'Wand A', exact: true }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Möbel auswählen' }), { target: { value: 'f:a' } });
  expect(destination.value).toBe(secondLocation.id);
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole('button', { name: 'Im Bestand speichern' }));
  expect(run).toHaveBeenCalledExactlyOnceWith('create_normalized_manual_stock', expect.objectContaining({
    name: 'Fixture beans', locationId: secondLocation.id, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'bags', closed: 2, opened: 0
  }), expect.any(Function));
});

test('a manual product save displays the actual safe conflict from the durable queue without altering the form or retrying', async () => {
  const repository = await openOutboxRepository({ factory: new IDBFactory() });
  const scope = createOutboxScope('https://fictional.example',
    '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
  const operationId = '00000000-0000-4000-8000-000000000003';
  const rpc = vi.fn(async () => ({ status: 409, data: null, error: {
    code: 'PT409', message: 'Product name or barcode already exists', details: 'private fictional server detail'
  } }));
  const worker = createOutboxWorker({
    repository, context: { scope, client: { rpc }, isCurrent: () => true,
      verifyAuthorization: async () => true, reconcileConfirmed: vi.fn() },
    locks: { request: async (_name, _options, callback) => callback({ name: 'fictional-lock' }) }
  });
  const discard = vi.fn(), retry = vi.fn(), onStockSaved = vi.fn();
  function AppHarness() {
    const [version, setVersion] = useState(0);
    async function run(workflow, payload) {
      await repository.enqueue(createInventoryOutboxDraft(scope, {
        confirmed: false, workflow, request: {
          p_household_id: scope.householdId, p_operation_id: operationId, p_payload: payload
        }
      }, Date.now()));
      await worker.processNext();
      setVersion(value => value + 1);
      return false;
    }
    return <><OutboxReview read={() => repository.list(scope)} version={version}
      retry={retry} discard={discard}/><Harness run={run} onStockSaved={onStockSaved}/></>;
  }
  try {
    render(<AppHarness/>);
    fireEvent.click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
    const form = within(screen.getByRole('form', { name: 'Produkt manuell hinzufügen' }));
    fireEvent.change(form.getByLabelText('Produkt'), { target: { value: 'Fictional pepper' } });
    fireEvent.click(form.getByRole('button', { name: 'Im Bestand speichern' }));
    expect(await screen.findByText(/demselben Namen oder Barcode/)).toBeTruthy();
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    expect(form.getByLabelText('Produkt').value).toBe('Fictional pepper');
    const saved = await repository.get(scope, operationId);
    expect(saved.payload.request.p_payload.name).toBe('Fictional pepper');
    expect(saved.failure).toEqual({ kind: 'conflict', code: 'MANUAL_STOCK_DUPLICATE' });
    expect(saved.receipt).toBeNull();
    expect(screen.queryByText('private fictional server detail')).toBeNull();
    expect(onStockSaved).not.toHaveBeenCalled();
    expect(retry).not.toHaveBeenCalled();
    expect(discard).not.toHaveBeenCalled();
  } finally { repository.close(); }
});
