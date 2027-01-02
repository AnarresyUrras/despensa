import { test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp, click, type, state, goTab } from '../helpers.jsx';

const meal = { id: 'm1', name: 'Beans meal', portions: 0, ingredients: [],
  recipeIngredients: [{ name: 'Beans', qty: 2000, unit: 'g' }] };
const entry = { id: 'physical-manual:["beans","g"]', name: 'Beans', qty: 2000, unit: 'g', done: false };
const initial = { stock: [], freezerMeals: [meal], cooks: [{ id: 'cook:1', slot: 1, mealId: 'm1' }],
  shopping: [entry], categories: [{ id: 'shelf', name: 'Cans shelf' }] };

function form() { return within(screen.getByRole('form', { name: 'Manuellen Einkauf erfassen' })); }
function openNew() {
  click(screen.getByRole('button', { name: 'Kauf erfassen' }));
  type(form().getByLabelText('Produkt im Vorrat'), 'new');
  type(form().getByLabelText('Lagerort'), 'shelf');
  type(form().getByLabelText('Bestandseinheit'), 'Dosen');
  type(form().getByLabelText('Füllmenge je Einheit'), '400');
  type(form().getByLabelText('Füllmengeneinheit'), 'g');
}
test('confirms a partial then complete purchase, recalculates recipe stock and persists after reload', () => {
  const view = renderApp({ ...initial, shopping: [] }, 'Übersicht');
  click(screen.getByRole('button', { name: 'Zutaten und Vorrat' }));
  click(screen.getByRole('button', { name: 'Zur Einkaufsliste (1)' }));
  expect(state().shopping.find(item => item.id === entry.id).qty).toBe(2000);
  goTab('Einkaufsliste');
  openNew();
  type(form().getByLabelText(/Gekaufte Einheiten/), '2');
  expect(form().getByRole('status').textContent).toContain('1200 g');
  click(form().getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(state().stock[0]).toMatchObject({ name: 'Beans', closed: 2, packSize: 400, location: 'Cans shelf' });
  expect(state().shopping.find(item => item.id === entry.id).qty).toBe(1200);
  click(screen.getByRole('button', { name: 'Kauf erfassen' }));
  type(form().getByLabelText('Produkt im Vorrat'), state().stock[0].id);
  type(form().getByLabelText(/Gekaufte Einheiten/), '3');
  click(form().getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(state().stock[0].closed).toBe(5);
  expect(state().shopping.find(item => item.id === entry.id)).toBeUndefined();
  expect(screen.queryByRole('region', { name: 'Fehlende Rezeptzutaten' })).toBeNull();
  const saved = state();
  view.unmount();
  renderApp(saved, 'Einkaufsliste');
  expect(state().stock[0].closed).toBe(5);
  expect(state().shopping.find(item => item.id === entry.id)).toBeUndefined();
  goTab('Vorrat');
  expect(state().stock[0].name).toBe('Beans');
});
test('does not buy when checked or when the review is cancelled', () => {
  renderApp(initial, 'Einkaufsliste');
  click(screen.getByRole('button', { name: 'Beans abhaken' }));
  click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
  expect(state().stock).toEqual([]);
  openNew();
  type(form().getByLabelText(/Gekaufte Einheiten/), '5');
  click(form().getByRole('button', { name: 'Abbrechen' }));
  expect(state().stock).toEqual([]);
  expect(state().shopping.find(item => item.id === entry.id).qty).toBe(2000);
});

test('reviews linked minimum-stock purchases, preserves the real residual need and clears the check', () => {
  const view = renderApp({ ...initial, cooks: [], shopping: [],
    stock: [{ id: 'existing', name: 'Beans', closed: 1, opened: 0, min: 5, unit: 'Dosen', location: 'Cans shelf' }] }, 'Einkaufsliste');
  click(screen.getByRole('button', { name: 'Beans abhaken' }));
  click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
  click(screen.getByRole('button', { name: 'Kauf erfassen' }));
  expect(form().queryByLabelText('Produkt im Vorrat')).toBeNull();
  expect(form().getByRole('button', { name: 'Einkauf bestätigen' }).disabled).toBe(true);
  type(form().getByLabelText(/Gekaufte Einheiten/), '2');
  expect(form().getByRole('status').textContent).toContain('2 Dosen');
  click(form().getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(state().stock[0].closed).toBe(3);
  expect(state().shopping.find(item => item.id === 'auto:existing').qty).toBe(2);
  expect(state().shopping.some(item => item.checkedFor === 'auto:existing')).toBe(false);
  const saved = state();
  view.unmount();
  renderApp(saved, 'Einkaufsliste');
  click(screen.getByRole('button', { name: 'Kauf erfassen' }));
  type(form().getByLabelText(/Gekaufte Einheiten/), '4');
  click(form().getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(state().stock[0].closed).toBe(7);
  expect(state().shopping.find(item => item.id === 'auto:existing')).toBeUndefined();
  expect(state().freezerLog.filter(item => item.scope === 'stock')).toHaveLength(2);
});

test('keeps a linked pet restock entry at its original unit and reduces it by the acquired count', () => {
  renderApp({ ...initial, cooks: [], stock: [{ id: 'existing', name: 'Beans', closed: 1, opened: 0, min: 0,
    unit: 'Dosen', location: 'Cans shelf' }],
    shopping: [{ id: 'restock:example', stockId: 'existing', name: 'Beans', qty: 6, unit: 'Dosen', done: false }] }, 'Einkaufsliste');
  click(screen.getByRole('button', { name: 'Kauf erfassen' }));
  type(form().getByLabelText(/Gekaufte Einheiten/), '2');
  click(form().getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(state().shopping).toEqual([expect.objectContaining({ id: 'restock:example', stockId: 'existing', qty: 4, unit: 'Dosen', done: false })]);
  expect(state().stock[0].closed).toBe(3);
});
