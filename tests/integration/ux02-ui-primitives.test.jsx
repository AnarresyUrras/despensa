import { afterEach, describe, test, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Button, IconButton } from '../../src/components/ui/Button.jsx';
import { FormField } from '../../src/components/ui/FormField.jsx';
import { EditForm } from '../../src/components/ui/EditForm.jsx';
import { InventoryViewSwitch, SearchBox } from '../../src/components/ui/ViewControls.jsx';

// Keep these isolated from application persistence and cloud services.
afterEach(cleanup);

describe('UX-02 shared UI primitives', () => {
  test('buttons default to non-submit and explicit submit remains available', () => {
    const save = vi.fn(event => event.preventDefault());
    const action = vi.fn();
    render(<form onSubmit={save}><Button onClick={action}>Aktion</Button><Button type="submit">Speichern</Button></form>);
    fireEvent.click(screen.getByRole('button', { name: 'Aktion' }));
    expect(action).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(save).toHaveBeenCalledOnce();
  });

  test('pending and disabled actions cannot be clicked', () => {
    const action = vi.fn();
    render(<><Button pending onClick={action}>Speichern</Button><Button disabled onClick={action}>Löschen</Button></>);
    const pending = screen.getByRole('button', { name: 'Speichern' });
    expect(pending.disabled).toBe(true);
    expect(pending.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(pending);
    fireEvent.click(screen.getByRole('button', { name: 'Löschen' }));
    expect(action).not.toHaveBeenCalled();
  });

  test('icon-only actions have an accessible name and keep their tooltip', () => {
    const action = vi.fn();
    render(<IconButton label="Abmelden" onClick={action}><svg aria-hidden="true" /></IconButton>);
    const button = screen.getByRole('button', { name: 'Abmelden' });
    expect(button.title).toBe('Abmelden');
    fireEvent.click(button);
    expect(action).toHaveBeenCalledOnce();
  });

  test('field labels, hints and errors are associated without altering the input value', () => {
    const { rerender } = render(<FormField label="Name" defaultValue="Testprodukt" hint="Bitte angeben" error="Ungültig" />);
    const input = screen.getByRole('textbox', { name: 'Name' });
    const ids = input.getAttribute('aria-describedby').split(' ');
    expect(ids.map(id => document.getElementById(id).textContent)).toEqual(['Bitte angeben', 'Ungültig']);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(input, { target: { value: 'Neues Produkt' } });
    rerender(<FormField label="Name" defaultValue="Testprodukt" hint="Bitte angeben" />);
    expect(input.value).toBe('Neues Produkt');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBe(ids[0]);
  });

  test('repeated field labels use unique control identifiers', () => {
    render(<><FormField label="Name" /><FormField label="Name" /></>);
    const inputs = screen.getAllByRole('textbox', { name: 'Name' });
    expect(inputs[0].id).not.toBe(inputs[1].id);
  });

  test('edit form preserves text, number, select, textarea and custom field behavior', () => {
    const save = vi.fn();
    const cancel = vi.fn();
    render(<EditForm fields={[
      ['name', 'Name', 'text'], ['qty', 'Menge', 'number'], ['place', 'Ort', 'select', ['A', 'B']],
      ['note', 'Notiz', 'textarea'], ['custom', 'Spezial', 'text']
    ]} initial={{ name: 'Testprodukt', qty: 2, place: 'Alt', note: '', custom: 'x' }} onSave={save} onCancel={cancel}
    renderField={(key, values, setValues) => key === 'custom' ? <label key={key}>Spezial<input value={values[key]} onChange={event => {
      const value = event.target.value;
      setValues(previous => ({ ...previous, [key]: value }));
    }} /></label> : undefined} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Neu' } });
    fireEvent.change(screen.getByLabelText('Menge'), { target: { value: '3.5' } });
    expect(screen.getByLabelText('Ort').value).toBe('Alt');
    fireEvent.change(screen.getByLabelText('Ort'), { target: { value: 'B' } });
    fireEvent.change(screen.getByLabelText('Notiz'), { target: { value: 'Test' } });
    fireEvent.change(screen.getByLabelText('Spezial'), { target: { value: 'y' } });
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(save).toHaveBeenCalledWith({ name: 'Neu', qty: '3.5', place: 'B', note: 'Test', custom: 'y' });
  });

  test('custom location controls can update multiple fields and omit the default box control', () => {
    const save = vi.fn();
    render(<EditForm
      fields={[
        ['name', 'Name', 'text'], ['location', 'Lagerort', 'text'], ['box', 'Box', 'text']
      ]}
      initial={{ name: 'Testgericht', location: 'A', box: '1' }}
      onSave={save}
      onCancel={vi.fn()}
      renderField={(field, values, setValues) => field === 'location'
        ? <label key={field}>Lagerort
            <select value={values.location} onChange={event => {
              const location = event.target.value;
              setValues(previous => ({ ...previous, location, box: '2' }));
            }}>
              <option value="A">A</option>
              <option value="B">B</option>
            </select>
          </label>
        : field === 'box' ? null : undefined}
    />);
    expect(screen.queryByLabelText('Box')).toBeNull();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Neues Gericht' } });
    fireEvent.change(screen.getByLabelText('Lagerort'), { target: { value: 'B' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(save).toHaveBeenCalledWith({ name: 'Neues Gericht', location: 'B', box: '2' });
  });

  test('busy edit form rejects submission and retains its draft', () => {
    const save = vi.fn();
    const props = { fields: [['name', 'Name', 'text']], initial: { name: 'Alt' }, onSave: save, onCancel: vi.fn() };
    const { container, rerender } = render(<EditForm {...props} busy />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Entwurf' } });
    expect(screen.getByRole('button', { name: 'Speichern…' }).disabled).toBe(true);
    fireEvent.submit(container.querySelector('form'));
    expect(save).not.toHaveBeenCalled();
    rerender(<EditForm {...props} busy={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(save).toHaveBeenCalledWith({ name: 'Entwurf' });
  });

  test('view switching exposes its selected state and preserves search reset options', () => {
    const setView = vi.fn();
    const setSearch = vi.fn();
    const props = { view: 'stock', setView, setSearch, logCount: 2, showLayout: true };
    const { rerender } = render(<InventoryViewSwitch {...props} />);
    expect(screen.getByRole('button', { name: 'Bestand' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Lagerorte' }));
    expect(setView).toHaveBeenCalledWith('layout');
    expect(setSearch).toHaveBeenCalledWith('');
    setSearch.mockClear();
    rerender(<InventoryViewSwitch {...props} view="layout" resetSearch={false} />);
    expect(screen.getByRole('button', { name: 'Lagerorte' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Bewegungen (2)' }));
    expect(setView).toHaveBeenCalledWith('log');
    expect(setSearch).not.toHaveBeenCalled();
  });

  test('search retains its existing callback and has an accessible name', () => {
    const setSearch = vi.fn();
    render(<SearchBox placeholder="Produkt suchen" search="" setSearch={setSearch} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Produkt suchen' }), { target: { value: 'Reis' } });
    expect(setSearch).toHaveBeenCalledWith('Reis');
  });
});
