import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { IngredientsEditor } from '../../src/features/recipes/IngredientsEditor.jsx';
import { CookPicker } from '../../src/features/meal-planning/CookPicker.jsx';
import { PlanPicker } from '../../src/features/meal-planning/PlanPicker.jsx';
import { EditForm } from '../../src/components/ui/EditForm.jsx';
import { LogList } from '../../src/components/LogList.jsx';
import { BarcodeScanner } from '../../src/features/inventory/BarcodeScanner.jsx';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';
import { AppLocale } from '../../src/i18n/appLocale.js';

const camera = vi.hoisted(() => ({ decode: vi.fn() }));
vi.mock('@zxing/browser', () => ({
  BrowserMultiFormatReader: class {
    decodeFromConstraints(...args) { return camera.decode(...args); }
  }
}));

const stock = [{ id: 's1', name: 'Linsen', location: 'Schrank 1' }];
const meals = [
  { id: 'm1', name: 'Linsen', date: '2026-01-01', portions: 3, ingredients: [] },
  { id: 'm2', name: 'Suppe', date: '2026-02-01', portions: 0, ingredients: [] }
];

function IngredientHarness({ initial = [] }) {
  const [value, setValue] = useState(initial);
  return <IngredientsEditor stock={stock} value={value} onChange={setValue}/>;
}

const close = container => fireEvent.click(container.querySelector('button.icon-btn'));

function cookProps(overrides = {}) {
  return { slot: 1, current: null, meals, stock, fileUrls: {}, onPick: vi.fn(),
    onCreate: vi.fn(), onClose: vi.fn(), saving: false, ...overrides };
}
function planProps(overrides = {}) {
  return { day: '2026-12-10', current: null, meals, availableOf: m => m.portions,
    fileUrls: {}, expiring: [], onSave: vi.fn(), onRemove: vi.fn(), onClose: vi.fn(),
    saving: false, ...overrides };
}

describe('EditForm', () => {
  const fields = [['name', 'Produkt', 'text'], ['qty', 'Menge', 'number'],
    ['location', 'Lagerort', 'select', ['Schrank 1']], ['notes', 'Notizen', 'textarea']];
  const initial = { name: 'Reis', qty: 0, location: 'Schrank 2' };
  test('preserves initial values, existing select options and edited payload', () => {
    const onSave = vi.fn();
    render(<EditForm fields={fields} initial={initial} onSave={onSave} onCancel={vi.fn()}/>);
    expect(screen.getByLabelText('Menge').value).toBe('0');
    expect(screen.getByLabelText('Lagerort').value).toBe('Schrank 2');
    fireEvent.change(screen.getByLabelText('Produkt'), { target: { value: 'Linsen' } });
    fireEvent.change(screen.getByLabelText('Menge'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Notizen'), { target: { value: 'Test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenCalledWith({ name: 'Linsen', qty: '2', location: 'Schrank 2', notes: 'Test' });
  });
  test('retains the draft and prevents duplicate submission while awaiting confirmation', async () => {
    let complete;
    const onSave = vi.fn().mockImplementationOnce(() => new Promise(resolve => { complete = resolve; })).mockReturnValueOnce(true);
    render(<EditForm fields={fields} initial={initial} onSave={onSave} onCancel={vi.fn()} t={i18n.forLocale('es').t}/>);
    fireEvent.change(screen.getByLabelText('Produkt'), { target: { value: 'Linsen' } });
    const save = screen.getByRole('button', { name: 'Guardar' });
    fireEvent.click(save);
    fireEvent.submit(save.closest('form'));
    expect(onSave).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Guardando…' }).disabled).toBe(true);
    await act(async () => complete(false));
    expect(screen.getByRole('alert').textContent).toContain('Guardado sin confirmar');
    expect(screen.getByLabelText('Produkt').value).toBe('Linsen');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });
  test('announces rejected saves without clearing inputs', async () => {
    render(<EditForm fields={fields} initial={initial} onSave={async () => { throw Error('fictional failure'); }} onCancel={vi.fn()}/>);
    fireEvent.change(screen.getByLabelText('Menge'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Speicherung nicht bestätigt');
    expect(screen.getByLabelText('Menge').value).toBe('3');
  });
  test('disables save while busy and preserves cancel callback', () => {
    const onSave = vi.fn(), onCancel = vi.fn();
    render(<EditForm fields={fields} initial={initial} onSave={onSave} onCancel={onCancel} busy/>);
    const save = screen.getByRole('button', { name: 'Speichern…' });
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('LogList', () => {
  test('renders empty state', () => {
    render(<LogList entries={[]} empty="Keine Buchungen"/>);
    expect(screen.getByText('Keine Buchungen')).toBeTruthy();
  });
  test('renders grouped movement, metadata, sign and default unit', () => {
    render(<LogList empty="Empty" entries={[{ id: '1', name: 'Linsen', type: 'out', qty: 2,
      count: 2, ts: '2026-12-10T12:00:00Z', location: 'Schrank 1', by: 'Test user', note: 'Test note' }]}/>);
    expect(screen.getByText('Linsen')).toBeTruthy();
    expect(screen.getByText(/2 Buchungen.*Test user.*Test note/)).toBeTruthy();
    expect(screen.getByText('−2')).toBeTruthy();
    expect(screen.getByText('Portionen')).toBeTruthy();
  });
});

describe('IngredientsEditor', () => {
  test('adds, links and removes an ingredient through controlled state', () => {
    render(<IngredientHarness/>);
    fireEvent.click(screen.getByRole('button', { name: 'Zutat' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 's1' } });
    expect(screen.getByRole('combobox').value).toBe('s1');
    expect(screen.queryByPlaceholderText('Name der Zutat')).toBeNull();
    fireEvent.click(screen.getByTitle('Zutat entfernen'));
    expect(screen.queryByRole('combobox')).toBeNull();
  });
  test('imports matched ingredients and avoids duplicates', () => {
    render(<IngredientHarness initial={[{ stockId: 's1', name: 'Linsen', qty: 1 }]}/>);
    fireEvent.click(screen.getByText(/Zutatenliste einfügen/));
    fireEvent.change(screen.getByPlaceholderText(/200 g Linsen/), { target: { value: '200 g Linsen\n2 Zwiebeln\n2 Zwiebeln' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zutaten übernehmen' }));
    expect(screen.getAllByRole('combobox')).toHaveLength(2);
    expect(screen.getByPlaceholderText('Name der Zutat').value).toBe('Zwiebeln');
    expect(screen.getByPlaceholderText(/200 g Linsen/).value).toBe('');
  });
  test('preserves a reference to deleted stock', () => {
    render(<IngredientHarness initial={[{ stockId: 'deleted', name: 'Reis', qty: 2 }]}/>);
    expect(screen.getByRole('option', { name: 'Reis (gelöscht)' }).value).toBe('deleted');
    expect(screen.getByRole('combobox').value).toBe('deleted');
  });
});

describe('CookPicker', () => {
  test('filters recipes, picks by identifier and cancels', () => {
    const props = cookProps();
    const { container } = render(<CookPicker {...props}/>);
    fireEvent.change(screen.getByPlaceholderText('Rezept suchen…'), { target: { value: 'suppe' } });
    expect(screen.queryByText('Linsen')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Suppe/ }));
    expect(props.onPick).toHaveBeenCalledWith('m2');
    close(container);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
  test('creates a recipe and selects the returned identifier', async () => {
    const props = cookProps({ onCreate: vi.fn().mockResolvedValue('new-id') });
    render(<CookPicker {...props}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Neues Rezept' }));
    fireEvent.change(screen.getByLabelText('Name des Rezepts'), { target: { value: 'Test recipe' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rezept speichern und wählen' }));
    await waitFor(() => expect(props.onPick).toHaveBeenCalledWith('new-id'));
    expect(props.onCreate).toHaveBeenCalledWith({ name: 'Test recipe', recipeUrl: '', photo: null, pdf: null, ingredients: [] });
    expect(screen.getByPlaceholderText('Rezept suchen…')).toBeTruthy();
  });
  test('keeps form data when creation returns no identifier', async () => {
    const props = cookProps({ onCreate: vi.fn().mockResolvedValue(null) });
    render(<CookPicker {...props}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Neues Rezept' }));
    fireEvent.change(screen.getByLabelText('Name des Rezepts'), { target: { value: 'Test recipe' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rezept speichern und wählen' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rezept speichern und wählen' }).disabled).toBe(false));
    expect(props.onPick).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Name des Rezepts').value).toBe('Test recipe');
  });
});

describe('PlanPicker', () => {
  test('filters unavailable meals and caps portions at availability', () => {
    const props = planProps();
    render(<PlanPicker {...props}/>);
    expect(screen.queryByText('Suppe')).toBeNull();
    expect(screen.getByRole('button', { name: 'Speichern' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Linsen/ }));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(props.onSave).toHaveBeenCalledWith('m1', 3, props.day, true);
  });
  test('supports removing an existing plan and closing', () => {
    const props = planProps({ current: { mealId: 'm2', portions: 1 } });
    const { container } = render(<PlanPicker {...props}/>);
    expect(screen.getByText('Suppe')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Entfernen' }));
    close(container);
    expect(props.onRemove).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('BarcodeScanner', () => {
  beforeEach(() => { camera.decode.mockReset(); });
  test.each([
    ['de', 'Bei der Suche nach unbekannten numerischen Barcodes wird die Nummer an den Datenanbieter gesendet.'],
    ['es', 'Al buscar códigos de barras numéricos desconocidos, se envía el número al proveedor de datos.'],
    ['en', 'When looking up unknown numeric barcodes, the code is sent to the data provider.']
  ])('discloses the external lookup and links to the data source and license in %s', async (locale, notice) => {
    camera.decode.mockRejectedValue(new Error('Test camera error'));
    render(<AppLocale.Provider value={{ ...i18n.forLocale(locale), formats: createLocaleFormatters(locale) }}>
      <BarcodeScanner onDetect={vi.fn()} onClose={vi.fn()}/>
    </AppLocale.Provider>);
    expect(screen.getByText(notice)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Food Facts' }).getAttribute('href')).toBe('https://world.openfoodfacts.org/');
    expect(screen.getByRole('link', { name: 'ODbL 1.0' }).getAttribute('href')).toBe('https://opendatacommons.org/licenses/odbl/1-0/');
    await screen.findByRole('alert');
  });
  test('reports a detected code once and stops the camera', async () => {
    const stop = vi.fn(), onDetect = vi.fn();
    camera.decode.mockResolvedValue({ stop });
    render(<BarcodeScanner onDetect={onDetect} onClose={vi.fn()}/>);
    await waitFor(() => expect(camera.decode).toHaveBeenCalledTimes(1));
    const callback = camera.decode.mock.calls[0][2];
    await act(async () => { callback({ getText: () => '12345678' }); callback({ getText: () => '99999999' }); });
    expect(onDetect).toHaveBeenCalledTimes(1);
    expect(onDetect).toHaveBeenCalledWith('12345678');
    expect(stop).toHaveBeenCalled();
  });
  test('stops active controls when closed and ignores late detections', async () => {
    const stop = vi.fn(), onDetect = vi.fn(), onClose = vi.fn();
    camera.decode.mockResolvedValue({ stop });
    const { container, unmount } = render(<BarcodeScanner onDetect={onDetect} onClose={onClose}/>);
    await waitFor(() => expect(camera.decode).toHaveBeenCalledTimes(1));
    const callback = camera.decode.mock.calls[0][2];
    close(container);
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(stop).toHaveBeenCalled();
    callback({ getText: () => '12345678' });
    expect(onDetect).not.toHaveBeenCalled();
  });
  test('stops controls even if camera initialization completes after unmount', async () => {
    const stop = vi.fn(), onDetect = vi.fn();
    let resolve;
    camera.decode.mockImplementation(() => new Promise(r => { resolve = r; }));
    const { unmount } = render(<BarcodeScanner onDetect={onDetect} onClose={vi.fn()}/>);
    await waitFor(() => expect(camera.decode).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => { resolve({ stop }); });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(onDetect).not.toHaveBeenCalled();
  });
  test('allows trimmed manual input after a camera error and rejects empty input', async () => {
    const onDetect = vi.fn();
    camera.decode.mockRejectedValue(new Error('Test camera error'));
    render(<BarcodeScanner onDetect={onDetect} onClose={vi.fn()}/>);
    await screen.findByText(/Kamera nicht verfügbar: Test camera error/);
    expect(screen.getByRole('alert').textContent).toContain('Test camera error');
    const input = screen.getByPlaceholderText(/EAN, z. B./);
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onDetect).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: ' 12345678 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onDetect).toHaveBeenCalledWith('12345678');
  });
});
