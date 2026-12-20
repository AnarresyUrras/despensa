import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { LogList } from '../../src/components/LogList.jsx';
import { EditForm } from '../../src/components/ui/EditForm.jsx';
import { FormField } from '../../src/components/ui/FormField.jsx';
import { InventoryViewSwitch, SearchBox } from '../../src/components/ui/ViewControls.jsx';
import { createI18n, createLocaleFormatters } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';
import { fmtDate, fmtDateTime, localDay } from '../../src/utils/dates.js';

const es = {
  common: {
    'actions.cancel': 'Cancelar',
    'actions.save': 'Guardar',
    'actions.saving': 'Guardando…'
  },
  shared: {
    'form.edit': 'Editar',
    'location.placeholder': 'Elige una ubicación',
    'search.accessibleName': 'Buscar',
    'inventory.stock': 'Existencias',
    'inventory.movements': 'Movimientos ({count})',
    'log.bookings': { one: '{formattedCount} registro', other: '{formattedCount} registros' },
    'log.portions': 'Raciones'
  }
};
const spanish = () => createI18n({ de, es }, { strict: true }).forLocale('es-ES').t;
const ts = '2026-01-03T22:30:00Z';

describe('I18N-03 shared control localization', () => {
  test('localizes edit actions and the empty option without modifying the submitted values or labels', () => {
    const t = spanish();
    const save = vi.fn();
    const cancel = vi.fn();
    const fields = [
      ['name', 'Product label from caller', 'text'],
      ['locationId', 'Location label from caller', 'location', [{ id: 'fridge-001', name: 'Never translate {name}' }]]
    ];
    const props = { fields, initial: { name: 'Original', locationId: 'stale-id' }, onSave: save, onCancel: cancel, t };
    const { container, rerender } = render(<EditForm {...props} busy />);
    expect(screen.getByRole('heading', { name: 'Editar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Guardando…' }).disabled).toBe(true);
    fireEvent.submit(container.querySelector('form'));
    expect(save).not.toHaveBeenCalled();
    const select = screen.getByRole('combobox', { name: 'Location label from caller' });
    expect(select.required).toBe(true);
    expect(select.value).toBe('');
    expect(within(select).getByRole('option', { name: 'Elige una ubicación' }).value).toBe('');
    expect(within(select).getByRole('option', { name: 'Never translate {name}' }).value).toBe('fridge-001');
    fireEvent.change(select, { target: { value: 'fridge-001' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Product label from caller' }), { target: { value: 'Tomate {name}' } });
    rerender(<EditForm {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(cancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(save).toHaveBeenCalledExactlyOnceWith({ name: 'Tomate {name}', locationId: 'fridge-001' });
  });

  test('translates only the generic search fallback and preserves caller-provided validation text', () => {
    const t = spanish();
    const setSearch = vi.fn();
    const { rerender } = render(<SearchBox t={t} search="" setSearch={setSearch} />);
    const search = screen.getByRole('textbox', { name: 'Buscar' });
    expect(search.hasAttribute('placeholder')).toBe(false);
    fireEvent.change(search, { target: { value: 'Reis' } });
    expect(setSearch).toHaveBeenCalledExactlyOnceWith('Reis');
    rerender(<>
      <SearchBox t={t} placeholder="Feature-specific search" search="Reis" setSearch={setSearch} />
      <FormField label="Feature field" error="Feature validation {value}" defaultValue="Original" />
    </>);
    expect(screen.getByRole('textbox', { name: 'Feature-specific search' }).value).toBe('Reis');
    const field = screen.getByRole('textbox', { name: 'Feature field' });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field.getAttribute('aria-describedby')).textContent).toBe('Feature validation {value}');
  });

  test('formats the movement count and keeps view IDs and search-reset behavior canonical', () => {
    const t = spanish();
    const setView = vi.fn(), setSearch = vi.fn();
    const formats = createLocaleFormatters('es-ES-u-nu-arab');
    render(<InventoryViewSwitch t={t} formats={formats} view="stock" setView={setView}
      logCount={1234} resetSearch={false} setSearch={setSearch} showLayout showKitchen />);
    expect(screen.getByRole('button', { name: 'Existencias' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Movimientos (١٢٣٤)' }));
    expect(setView).toHaveBeenLastCalledWith('log');
    fireEvent.click(screen.getByRole('button', { name: 'Lagerorte' }));
    expect(setView).toHaveBeenLastCalledWith('layout');
    fireEvent.click(screen.getByRole('button', { name: 'Meine Küche' }));
    expect(setView).toHaveBeenLastCalledWith('kitchen');
    expect(setSearch).not.toHaveBeenCalled();
  });

  test('localizes the movement log dates and labels without translating record contents or units', () => {
    const t = spanish();
    const formats = createLocaleFormatters('es-ES', { timeZone: 'Europe/Berlin' });
    const grouped = { id: 'one', name: 'User food', type: 'in', qty: 1.25, count: 2, ts,
      location: 'User fridge', by: 'User actor', note: 'User note' };
    const single = { ...grouped, id: 'two', name: 'Other food', type: 'out', count: 1, unit: 'kg' };
    render(<LogList t={t} formats={formats} entries={[grouped, single]} empty="Caller empty text" />);
    expect(screen.getByText('User food')).toBeTruthy();
    expect(screen.getByText('3/1/2026 · User fridge · 2 registros · User actor · User note')).toBeTruthy();
    expect(screen.getByText(/03\/01\/2026, 23:30.*User fridge/)).toBeTruthy();
    expect(screen.getByText('+1.25')).toBeTruthy();
    expect(screen.getByText('−1.25')).toBeTruthy();
    expect(screen.getByText('Raciones')).toBeTruthy();
    expect(screen.getByText('kg')).toBeTruthy();
  });

  test('keeps German movement dates and ungrouped counts unchanged at the default locale', () => {
    const first = { id: 'one', name: 'Linsen', type: 'in', qty: 2, count: 1234, ts, location: 'Schrank' };
    const second = { ...first, id: 'two', count: 1 };
    render(<LogList entries={[first, second]} empty="Leer" />);
    expect(screen.getByText(fmtDate(localDay(ts)) + ' · Schrank · 1234 Buchungen')).toBeTruthy();
    expect(screen.getByText(fmtDateTime(ts) + ' · Schrank')).toBeTruthy();
  });
});
