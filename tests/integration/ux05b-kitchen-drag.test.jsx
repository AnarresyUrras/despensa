import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { KitchenLayoutEditor } from '../../src/features/inventory/KitchenLayoutEditor.jsx';

const category = { id: 'cat:a', name: 'Fictional pantry' };
const item = { id: 'item:a', name: 'Schrank A', type: 'upper-cabinet', color: '#E3EDDF',
  x: 0, y: 0, width: 4, height: 3, locationId: category.id };
const layout = { id: 'layout:a', walls: [{ id: 'wall:a', name: 'Wand A', width: 20, height: 10,
  furniture: [item, { ...item, id: 'item:b', name: 'Schrank B', x: 8, locationId: null }] }] };
const button = name => screen.getByRole('button', { name, exact: true });

function openEditor() {
  const onApply = vi.fn();
  render(<KitchenLayoutEditor initialLayout={layout} categories={[category]} onApply={onApply} onCancel={vi.fn()}/>);
  const svg = screen.getByRole('img', { name: 'Entwurf Wand A' });
  svg.getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 100 });
  const furniture = () => svg.querySelector('[data-furniture-id="item:a"]');
  return { onApply, svg, furniture };
}

// Synthetic pointer events work even in DOM implementations without PointerEvent.
function pointer(target, type, x, y, id = 1) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: x }, clientY: { value: y }, pointerId: { value: id },
    button: { value: 0 }, isPrimary: { value: true }
  });
  fireEvent(target, event);
}

test('moves furniture on pointer release, keeping its identity and mapping', () => {
  const { svg, furniture, onApply } = openEditor();
  pointer(furniture(), 'pointerdown', 110, 60);
  pointer(svg, 'pointermove', 130, 80);
  expect(furniture().querySelector('[data-furniture-drawing]').getAttribute('x')).toBe('2');
  expect(onApply).not.toHaveBeenCalled();
  pointer(svg, 'pointerup', 130, 80);
  fireEvent.click(button('Entwurf übernehmen'));
  expect(onApply.mock.calls[0][0].walls[0].furniture[0]).toEqual({ ...item, x: 2, y: 2 });
  expect(layout.walls[0].furniture[0]).toEqual(item);
});

test('resizes furniture directly without moving its top-left corner', () => {
  const { svg, furniture, onApply } = openEditor();
  expect(screen.queryByRole('button', { name: 'Größe ändern' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Verschieben' })).toBeNull();
  const grip = furniture().querySelector('[data-resize-handle="item:a"]');
  expect(grip).not.toBeNull();
  pointer(grip, 'pointerdown', 137, 77);
  pointer(svg, 'pointerup', 157, 87);
  fireEvent.click(button('Entwurf übernehmen'));
  expect(onApply.mock.calls[0][0].walls[0].furniture[0]).toEqual({ ...item, width: 6, height: 4 });
});

test('rejects overlap and out-of-bounds movement without changing the draft', () => {
  const { svg, furniture, onApply } = openEditor();
  pointer(furniture(), 'pointerdown', 110, 60);
  pointer(svg, 'pointermove', 180, 60);
  expect(screen.getByRole('status').textContent).toMatch(/Ungültige Position/);
  pointer(svg, 'pointerup', 180, 60);
  expect(screen.getByRole('alert').textContent).toMatch(/überlappen/);
  pointer(furniture(), 'pointerdown', 110, 60);
  pointer(svg, 'pointerup', 90, 60);
  expect(screen.getByRole('alert').textContent).toMatch(/innerhalb der Wand/);
  fireEvent.click(button('Entwurf übernehmen'));
  expect(onApply.mock.calls[0][0]).toEqual(layout);
});

test('cancels a pointer gesture and ignores unrelated pointers', () => {
  const { svg, furniture, onApply } = openEditor();
  pointer(furniture(), 'pointerdown', 110, 60);
  pointer(svg, 'pointermove', 130, 80, 2);
  expect(furniture().querySelector('[data-furniture-drawing]').getAttribute('x')).toBe('0');
  pointer(svg, 'pointermove', 130, 80);
  pointer(svg, 'pointercancel', 130, 80);
  pointer(svg, 'pointerup', 130, 80);
  fireEvent.click(button('Entwurf übernehmen'));
  expect(onApply.mock.calls[0][0]).toEqual(layout);
});


test('rejects resizing into another cabinet and keeps its original geometry', () => {
  const { svg, furniture, onApply } = openEditor();
  pointer(furniture().querySelector('[data-resize-handle="item:a"]'), 'pointerdown', 137, 77);
  pointer(svg, 'pointerup', 197, 77);
  expect(screen.getByRole('alert').textContent).toMatch(/überlappen/);
  fireEvent.click(button('Entwurf übernehmen'));
  expect(onApply.mock.calls[0][0]).toEqual(layout);
});


test('selects a furniture row on the canvas without opening a blocking form', () => {
  const { svg, furniture, onApply } = openEditor();
  pointer(furniture(), 'pointerdown', 110, 60);
  pointer(svg, 'pointerup', 110, 60);
  const row = button('Wand A – Schrank A bearbeiten').closest('li');
  expect(row.getAttribute('aria-current')).toBe('true');
  expect(screen.queryByRole('heading', { name: 'Möbel konfigurieren' })).toBeNull();
  pointer(furniture(), 'pointerdown', 110, 60);
  pointer(svg, 'pointerup', 130, 80);
  expect(row.getAttribute('aria-current')).toBe('true');
  fireEvent.click(button('Entwurf übernehmen'));
  expect(onApply.mock.calls[0][0].walls[0].furniture[0]).toEqual({ ...item, x: 2, y: 2 });
});
