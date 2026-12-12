import { describe, expect, test, vi } from 'vitest';
import { createFreezerActions } from '../../src/features/freezer/freezerActions.js';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

function fixture(cloud = false) {
  const layout = createFreezerLayout({ name: 'Test freezer', levels: 1, rows: 1, columns: 2 });
  const meal = { id: 'm', name: 'Test meal', portions: 3, small: 1, date: '2026-01-01',
    location: layout.name, box: layout.compartments[0].id, recipeText: 'Keep', photoPath: 'test/photo',
    pdfPath: 'test/pdf', ingredients: [{ name: 'Test ingredient', qty: 1 }] };
  const data = { freezerMeals: [structuredClone(meal)], freezerLayouts: [layout] };
  const runInventoryWorkflow = vi.fn();
  const setMessage = vi.fn();
  const update = vi.fn((mutator, done) => { mutator(data); done?.(); return true; });
  const { moveMeal } = createFreezerActions({ supabase: cloud ? {} : null, dataRef: { current: data },
    runInventoryWorkflow, update, setMessage });
  return { data, meal, moveMeal, runInventoryWorkflow, update, setMessage,
    target: { location: layout.name, box: layout.compartments[1].id } };
}

describe('FREEZER-01: location-only move', () => {
  test('uses the existing RPC with only location changes and quantity preconditions', () => {
    const f = fixture(true);
    const done = vi.fn();
    f.moveMeal(f.meal, f.target, done);
    expect(f.runInventoryWorkflow).toHaveBeenCalledWith('edit_inventory_item', {
      kind: 'meal', id: f.meal.id, expected: { portions: 3, small: 1, box: f.meal.box },
      changes: { box: f.target.box }
    }, done);
    expect(f.update).not.toHaveBeenCalled();
  });

  test('preserves current recipe and attachments in local mode', () => {
    const f = fixture();
    f.data.freezerMeals[0].recipeText = 'Concurrent recipe edit';
    const done = vi.fn();
    expect(f.moveMeal(f.meal, f.target, done)).toBe(true);
    expect(f.data.freezerMeals[0]).toEqual({ ...f.meal, ...f.target, recipeText: 'Concurrent recipe edit' });
    expect(done).toHaveBeenCalledOnce();
  });

  test('rejects a stale source or removed destination before writing', () => {
    const f = fixture(true);
    f.data.freezerMeals[0].portions = 2;
    expect(f.moveMeal(f.meal, f.target)).toBe(false);
    f.data.freezerMeals[0].portions = 3;
    f.data.freezerLayouts[0].compartments.pop();
    expect(f.moveMeal(f.meal, f.target)).toBe(false);
    expect(f.runInventoryWorkflow).not.toHaveBeenCalled();
    expect(f.setMessage).toHaveBeenCalledTimes(2);
  });
});
