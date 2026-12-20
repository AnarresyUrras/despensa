import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { NormalizedProductEditForm } from '../../src/features/inventory/NormalizedProductEditForm.jsx';
import { stockFields } from '../../src/features/inventory/formFields.js';

test('v2 stock editing exposes opened amount and notes, but not a TK return or shared package fields', () => {
  const onSave = vi.fn();
  render(<NormalizedProductEditForm fields={stockFields([{ id: 'vorrat', name: 'Vorrat' }])}
    product={{ name: 'Erbsen', packSize: 400, packUnit: 'g', opened: 2, closed: 1, openedRemaining: 200, min: 0 }}
    onSave={onSave}/>);
  expect(screen.queryByLabelText('Lagerort')).toBeNull();
  expect(screen.queryByLabelText('Füllmenge')).toBeNull();
  expect(screen.getByLabelText('Restmenge (%)').value).toBe('25');
  fireEvent.change(screen.getByLabelText('Notizen'), { target: { value: 'Oben' } });
  fireEvent.change(screen.getByLabelText('Restmenge (%)'), { target: { value: '20' } });
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ notes: 'Oben', remainingPercent: '20' }));
});
