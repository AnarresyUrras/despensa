import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { KitchenFurnitureDrawing } from '../../src/features/inventory/KitchenFurnitureDrawing.jsx';
import { KitchenLayoutView } from '../../src/features/inventory/KitchenLayoutView.jsx';
import { KITCHEN_PRESETS } from '../../src/features/inventory/kitchenFurniturePresets.js';

const cabinet = { id: 'cabinet:a', type: 'upper-cabinet', name: 'Fictional cabinet', color: '#DCEBDD',
  x: 0, y: 0, width: 4, height: 3, locationId: 'cat:a' };
const hood = { id: 'hood:a', type: 'hood', name: 'Fictional hood', color: '#E0EBF0',
  x: 4, y: 0, width: 4, height: 3, locationId: null };
const layout = { id: 'layout:a', walls: [{ id: 'wall:a', name: 'Wand A', width: 24, height: 14,
  furniture: [cabinet, hood] }] };
const groups = [{ cat: { id: 'cat:a', name: 'Fictional pantry' }, items: [{ id: 'stock:a', name: 'Rice' }] }];

test('draws every catalog preset with its own type and only storage doors have handles', () => {
  const { container } = render(<svg>{KITCHEN_PRESETS.map(item =>
    <KitchenFurnitureDrawing key={item.type} item={item} showLabel={false}/>)}</svg>);
  expect(container.querySelectorAll('[data-furniture-drawing]')).toHaveLength(11);
  for (const item of KITCHEN_PRESETS) {
    const drawing = container.querySelector(`[data-furniture-drawing="${item.type}"]`);
    expect(drawing.getAttribute('width')).toBe(String(item.width));
    expect(drawing.querySelector('text')).toBeNull();
    expect(Boolean(drawing.querySelector('[data-furniture-handle]'))).toBe(
      ['upper-cabinet', 'lower-cabinet', 'tall-cabinet', 'refrigerator', 'drawer'].includes(item.type));
  }
});

test('shares the cabinet and hood drawings between the plan, editor and catalog', () => {
  const { container } = render(<KitchenLayoutView layout={layout} isPreview={false} groups={groups}
    onApplyLayout={vi.fn()}/>);
  const plan = container.querySelector('.kitchen-elevation');
  expect(plan.querySelector('[data-furniture-drawing="upper-cabinet"] [data-furniture-product-count]').textContent).toBe('1 Produkt');
  expect(plan.querySelector('[data-furniture-drawing="hood"] [data-furniture-product-count]')).toBeNull();
  const details = drawing => drawing.querySelector('g').innerHTML;
  const cabinetDetails = details(plan.querySelector('[data-furniture-drawing="upper-cabinet"]'));
  const hoodDetails = details(plan.querySelector('[data-furniture-drawing="hood"]'));
  fireEvent.click(screen.getByRole('button', { name: 'Küchenlayout bearbeiten' }));
  const canvas = container.querySelector('.kitchen-gesture-canvas');
  expect(details(canvas.querySelector('[data-furniture-drawing="upper-cabinet"]'))).toBe(cabinetDetails);
  expect(details(canvas.querySelector('[data-furniture-drawing="hood"]'))).toBe(hoodDetails);
  expect(container.querySelectorAll('.kitchen-catalog [data-furniture-drawing]')).toHaveLength(11);
  expect(container.querySelector('.kitchen-catalog [data-furniture-drawing="hood"] path')).not.toBeNull();
});

test('never shows inventory counts on reference elements, even with unexpected projection data', () => {
  const { container } = render(<svg><KitchenFurnitureDrawing item={{ ...hood, location: groups[0].cat,
    items: groups[0].items }}/></svg>);
  expect(container.querySelector('[data-furniture-product-count]')).toBeNull();
  expect(container.querySelector('[data-furniture-handle]')).toBeNull();
});
