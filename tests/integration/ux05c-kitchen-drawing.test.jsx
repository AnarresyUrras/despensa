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

test('gives each furniture instance its own paint servers and preserves custom finishes', () => {
  const custom = { ...cabinet, color: '#693D50' };
  const { container } = render(<svg>
    <KitchenFurnitureDrawing item={custom}/>
    <KitchenFurnitureDrawing item={{ ...custom, x: 5, name: 'Another cabinet' }}/>
  </svg>);
  const drawings = [...container.querySelectorAll('[data-furniture-drawing]')];
  const ids = [...container.querySelectorAll('linearGradient, radialGradient')].map(node => node.id);
  expect(ids).toHaveLength(16);
  expect(new Set(ids).size).toBe(ids.length);
  for (const drawing of drawings) {
    expect(drawing.querySelector('rect[fill="#693D50"]')).not.toBeNull();
    expect(drawing.style.getPropertyValue('--kitchen-sheen')).toBe(`url(#${drawing.querySelector('linearGradient').id})`);
    expect(drawing.querySelector('text').getAttribute('fill')).toBe('#FFFFFF');
  }
  expect(drawings[1].getAttribute('x')).toBe('5');
});

test('keeps reference drawings distinct and labels within their original bounds', () => {
  const fixtures = KITCHEN_PRESETS.map(item => ({ ...item, name: 'A very long custom furniture name' }));
  const { container } = render(<svg>{fixtures.map(item =>
    <KitchenFurnitureDrawing key={item.type} item={item}/>)}</svg>);
  for (const item of fixtures) {
    const drawing = container.querySelector(`[data-furniture-drawing="${item.type}"]`);
    const label = drawing.querySelector('text');
    expect(drawing.getAttribute('viewBox')).toBe(`0 0 ${item.width} ${item.height}`);
    expect(Number(label.getAttribute('x'))).toBe(item.width / 2);
    expect(Number(label.getAttribute('font-size'))).toBeLessThanOrEqual(item.height * .22);
    expect(Number(label.getAttribute('y'))).toBeLessThan(item.height);
  }
  expect(container.querySelector('[data-furniture-drawing="oven"] circle')).not.toBeNull();
  expect(container.querySelector('[data-furniture-drawing="sink"] circle')).not.toBeNull();
});

test('adds decorative shelf details without creating inventory or changing the drawing bounds', () => {
  const shelf = KITCHEN_PRESETS.find(item => item.type === 'shelf');
  const item = { ...shelf, x: 2, y: 3 };
  const { container } = render(<svg><KitchenFurnitureDrawing item={item}/></svg>);
  const drawing = container.querySelector('[data-furniture-drawing="shelf"]');
  expect(drawing.querySelector('[data-furniture-decoration]')).not.toBeNull();
  expect(drawing.querySelector('[data-furniture-product-count]')).toBeNull();
  expect(drawing.getAttribute('x')).toBe('2');
  expect(drawing.getAttribute('y')).toBe('3');
  expect(drawing.getAttribute('width')).toBe(String(shelf.width));
  expect(drawing.getAttribute('height')).toBe(String(shelf.height));
  expect(item).toEqual({ ...shelf, x: 2, y: 3 });
});
test('keeps the name plaque and product badge separate on shallow mapped furniture', () => {
  const item = { ...cabinet, type: 'drawer', name: 'Box', width: 8, height: 2,
    location: groups[0].cat, items: groups[0].items };
  const { container } = render(<svg><KitchenFurnitureDrawing item={item}/></svg>);
  const drawing = container.querySelector('[data-furniture-drawing="drawer"]');
  const name = drawing.querySelector('text:not([data-furniture-product-count])');
  const count = drawing.querySelector('[data-furniture-product-count]');
  const plaque = name.previousElementSibling;
  const badge = count.previousElementSibling;
  const bottom = Number(plaque.getAttribute('y')) + Number(plaque.getAttribute('height'));
  expect(bottom).toBeLessThan(Number(badge.getAttribute('y')));
  expect(Number(plaque.getAttribute('y'))).toBeGreaterThanOrEqual(0);
  expect(Number(badge.getAttribute('y')) + Number(badge.getAttribute('height'))).toBeLessThanOrEqual(item.height);
  expect(count.textContent).toBe('1 Produkt');
});
