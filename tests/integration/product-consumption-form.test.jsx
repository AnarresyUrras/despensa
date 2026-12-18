import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { InventoryView } from '../../src/features/inventory/InventoryView.jsx';
import { ProductEditForm } from '../../src/features/inventory/ProductEditForm.jsx';
import { ScannedStockReview } from '../../src/features/inventory/ScannedStockReview.jsx';
import { stockFields } from '../../src/features/inventory/formFields.js';

const product = { id: 'food', name: 'Testfutter', unit: 'Dosen', location: 'Haustiere', closed: 48, opened: 0, min: 0 };
const row = { household_id: 'home', stock_id: 'food', revision: 'r1', stock_unit: 'Dosen', processed_occurrences: 0,
  start_date: '2026-01-01', quantity: 2, interval_count: 1, interval_unit: 'day', minimum_stock: 12, enabled: true, notifications_enabled: true };
const expectedRule = { startDate: '2026-01-01', quantity: 2, interval: 1, intervalUnit: 'day', minimumStock: 12, enabled: true, notificationsEnabled: true };
const locations = [{ id: 'pets', name: 'Haustiere' }];
const fields = stockFields(locations);
const check = () => screen.getByRole('checkbox', { name: 'Verbrauchsregel hinzufügen' });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Speichern', exact: true }));
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function connection(data = row, error = null, available = true) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data, error }) };
  return { client: { from: vi.fn().mockReturnValue(query), rpc: vi.fn() }, householdId: 'home', available };
}
function edit(data = row, error = null, available = true) {
  const onSave = vi.fn(), onCancel = vi.fn();
  const cloud = connection(data, error, available);
  render(<ProductEditForm product={product} fields={fields} onSave={onSave} onCancel={onCancel} connection={cloud}/>);
  return { onSave, onCancel, cloud };
}
function ManualForm({ addStock, cloud }) {
  const [stockForm, setStockForm] = useState({ name: 'Testfutter', locationId: 'pets', closed: '48', opened: '0', unit: 'Dosen', expiry: '', min: '0' });
  return <InventoryView stockView="stock" stockGroups={[]} stockCount={0} locations={locations} searchBox={() => null}
    isEditing={() => false} showStockForm stockForm={stockForm} setStockForm={setStockForm} addStock={addStock} consumptionConnection={cloud}/>;
}

describe('PET-01 product form consumption configuration', () => {
  test('manual creation is opt-in and unchecked creation sends no rule change', () => {
    const addStock = vi.fn();
    render(<ManualForm addStock={addStock} cloud={connection(null)}/>);
    expect(check().checked).toBe(false);
    expect(screen.queryByLabelText('Startdatum')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Im Bestand speichern' }));
    expect(addStock).toHaveBeenCalledExactlyOnceWith(expect.anything(), undefined);
  });
  test('manual creation sends the chosen rule through the same product form', () => {
    const addStock = vi.fn();
    const cloud = connection(null);
    render(<ManualForm addStock={addStock} cloud={cloud}/>);
    fireEvent.click(check());
    change('Startdatum', '2026-01-01');
    change('Verbrauchsmenge (Dosen)', '2');
    change('Nachkaufgrenze (Dosen)', '12');
    fireEvent.click(screen.getByRole('button', { name: 'Im Bestand speichern' }));
    expect(addStock).toHaveBeenCalledExactlyOnceWith(expect.anything(), { expectedRevision: null, expectedUnit: 'Dosen', rule: expectedRule });
    expect(cloud.client.rpc).not.toHaveBeenCalled();
  });
  test('groups the compact options together and toggles each setting independently', () => {
    const addStock = vi.fn();
    render(<ManualForm addStock={addStock} cloud={connection(null)}/>);
    expect(screen.queryByRole('checkbox', { name: 'Verbrauch aktiv' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Hinweise aktiv' })).toBeNull();
    fireEvent.click(check());
    const consumption = screen.getByRole('checkbox', { name: 'Verbrauch aktiv' });
    const notifications = screen.getByRole('checkbox', { name: 'Hinweise aktiv' });
    const options = consumption.closest('.inventory-consumption-options');
    expect(options).toBeTruthy();
    expect(notifications.closest('.inventory-consumption-options')).toBe(options);
    expect(consumption.checked).toBe(true);
    expect(notifications.checked).toBe(true);
    fireEvent.click(screen.getByText('Hinweise aktiv', { exact: true }));
    expect(notifications.checked).toBe(false);
    expect(consumption.checked).toBe(true);
    change('Startdatum', '2026-01-01');
    change('Verbrauchsmenge (Dosen)', '2');
    change('Nachkaufgrenze (Dosen)', '12');
    fireEvent.click(screen.getByRole('button', { name: 'Im Bestand speichern' }));
    expect(addStock).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      expectedRevision: null, expectedUnit: 'Dosen', rule: { ...expectedRule, notificationsEnabled: false }
    });
  });
  test('invalid rule blocks the entire product save even when native validation is bypassed', () => {
    const addStock = vi.fn();
    render(<ManualForm addStock={addStock} cloud={connection(null)}/>);
    fireEvent.click(check());
    change('Verbrauchsmenge (Dosen)', '0');
    fireEvent.submit(screen.getByRole('button', { name: 'Im Bestand speichern' }).closest('form'));
    expect(addStock).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
  test('edit adds a new rule to an existing product with a confirmed absent rule', async () => {
    const { onSave } = edit(null);
    await screen.findByRole('checkbox', { name: 'Verbrauchsregel hinzufügen' });
    expect(check().checked).toBe(false);
    fireEvent.click(check());
    change('Startdatum', '2026-01-01');
    change('Verbrauchsmenge (Dosen)', '2');
    change('Nachkaufgrenze (Dosen)', '12');
    save();
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Testfutter' }), { expectedRevision: null, expectedUnit: 'Dosen', rule: expectedRule });
  });
  test('ordinary edit preserves the rule and pausing sends its loaded revision', async () => {
    const { onSave, cloud } = edit();
    await screen.findByRole('checkbox', { name: 'Verbrauchsregel hinzufügen' });
    change('Produkt', 'Testfutter neu');
    save();
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Testfutter neu' }), undefined);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Verbrauch aktiv' }));
    save();
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Testfutter neu' }), { expectedRevision: 'r1', expectedUnit: 'Dosen', rule: { ...expectedRule, enabled: false } });
    expect(cloud.client.rpc).not.toHaveBeenCalled();
  });
  test('unchecking stages removal; cancelling does not write anything', async () => {
    const { onSave, onCancel } = edit();
    await screen.findByRole('checkbox', { name: 'Verbrauchsregel hinzufügen' });
    fireEvent.click(check());
    expect(screen.getByText(/wird beim Speichern gelöscht/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
    save();
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.any(Object), { expectedRevision: 'r1', expectedUnit: 'Dosen', rule: null });
  });
  test('requires new quantities after a unit change and preserves the paused state', async () => {
    const { onSave } = edit();
    await screen.findByRole('checkbox', { name: 'Verbrauchsregel hinzufügen' });
    change('Einheit', 'Stück');
    expect(screen.getByLabelText('Verbrauchsmenge (Stück)').value).toBe('');
    expect(screen.getByLabelText('Nachkaufgrenze (Stück)').value).toBe('');
    fireEvent.submit(screen.getByRole('button', { name: 'Speichern', exact: true }).closest('form'));
    expect(onSave).not.toHaveBeenCalled();
    change('Verbrauchsmenge (Stück)', '3');
    change('Nachkaufgrenze (Stück)', '4');
    save();
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ unit: 'Stück' }), { expectedRevision: 'r1', expectedUnit: 'Stück', rule: { ...expectedRule, quantity: 3, minimumStock: 4, enabled: false } });
  });
  test('a previously paused rule with an old unit does not block an unrelated product edit', async () => {
    const { onSave } = edit({ ...row, stock_unit: 'Packungen', enabled: false });
    await screen.findByRole('checkbox', { name: 'Verbrauchsregel hinzufügen' });
    expect(screen.getByLabelText('Verbrauchsmenge (Dosen)').value).toBe('');
    change('Produkt', 'Testfutter neu');
    save();
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Testfutter neu' }), undefined);
  });
  test('lookup failure is not treated as an absent rule and product-only edits remain possible', async () => {
    const { onSave } = edit(null, new Error('network'));
    await screen.findByText(/Verbrauchsregel konnte nicht geladen werden/);
    expect(screen.queryByRole('checkbox', { name: 'Verbrauchsregel hinzufügen' })).toBeNull();
    save();
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.any(Object), undefined);
  });
  test('a temporarily disconnected cloud cannot change a rule', async () => {
    const { onSave } = edit(row, null, false);
    await screen.findByText('Verbrauchsregeln können nur bei aktiver Cloud-Verbindung bearbeitet werden.');
    expect(screen.queryByRole('checkbox', { name: 'Verbrauchsregel hinzufügen' })).toBeNull();
    save();
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.any(Object), undefined);
  });
  test('new scanned products can include a rule, known products only replenish', () => {
    const saveScanned = vi.fn();
    const props = { effectiveScanLocationId: 'pets', setScanLocationId: vi.fn(), locations, scanQty: '3', setScanQty: vi.fn(), saveScanned, connection: connection(null) };
    const draft = { unit: 'Packungen', ...expectedRule, quantity: '2', interval: '1', minimumStock: '12' };
    const { rerender } = render(<ScannedStockReview {...props} scanned={{ ean: '123', name: 'Testfutter', consumptionDraft: draft }} setScanned={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Im Bestand speichern' }));
    expect(saveScanned).toHaveBeenLastCalledWith({ expectedRevision: null, expectedUnit: 'Packungen', rule: expectedRule });
    rerender(<ScannedStockReview {...props} scanned={{ ean: '123', name: 'Testfutter', knownId: 'food' }} setScanned={vi.fn()}/>);
    expect(screen.queryByRole('checkbox', { name: 'Verbrauchsregel hinzufügen' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Im Bestand speichern' }));
    expect(saveScanned).toHaveBeenLastCalledWith(undefined);
  });
});
