import { test, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { FreezerLayoutView } from '../../src/features/freezer/FreezerLayoutView.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

test('a pending v2 freezer edit keeps the snapshot it started from', () => {
  const layouts = [
    { ...createFreezerLayout({ name: 'First', levels: 1, rows: 1, columns: 1 }), preferred: true },
    createFreezerLayout({ name: 'Second', levels: 1, rows: 1, columns: 1 })
  ];
  const onMutateLayout = vi.fn();
  const update = vi.fn();
  const props = { meals: [], layouts, onMutateLayout, update, setMessage: vi.fn() };
  const page = render(<FreezerLayoutView {...props}/>);
  fireEvent.click(within(screen.getByRole('region', { name: 'Second' }))
    .getByRole('button', { name: 'Konfiguration bearbeiten' }));
  fireEvent.change(screen.getByLabelText('Name des Gefrierschranks'), { target: { value: 'New name' } });
  page.rerender(<FreezerLayoutView {...props} layouts={[{ ...layouts[0], name: 'First remotely renamed' }, layouts[1]]}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(update).not.toHaveBeenCalled();
  expect(onMutateLayout).toHaveBeenCalledExactlyOnceWith({
    id: layouts[1].id,
    expectedLayouts: layouts,
    next: expect.objectContaining({ id: layouts[1].id, name: 'New name' })
  }, expect.any(Function));
});
