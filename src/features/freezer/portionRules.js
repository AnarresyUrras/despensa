import { addMealLocations, applyMealLocations, consumeMealPortions } from './mealLocationRules.js';

export function takeLocalPortion(d, id, size, logMove) {
  const m = d.freezerMeals.find(x => x.id === id);
  if (!m || m.portions <= 0) return;
  const small = Math.min(m.small || 0, m.portions);
  const medium = m.portions - small;
  if (size === 'S' && small <= 0) return;
  if (size === 'M' && medium <= 0) return;
  const useS = size ? size === 'S' : medium <= 0;
  const mixed = small > 0;

  if (m.portionLocations !== undefined) {
    const result = consumeMealPortions(m, 1, d.freezerLayouts, useS ? 'S' : 'M');
    applyMealLocations(m, result.meal);
    const source = result.deducted[0];
    logMove(d, { ...m, location: source.location, box: source.box }, 'out', 1,
      [m.portions === 0 ? 'Letzte Portion' : '', mixed ? 'Größe ' + (useS ? 'S' : 'M') : '']
        .filter(Boolean).join(' · '), 'freezer');
    return;
  }
  m.portions--;
  m.small = useS ? small - 1 : small;
  logMove(
    d, m, 'out', 1,
    [m.portions === 0 ? 'Letzte Portion' : '', mixed ? 'Größe ' + (useS ? 'S' : 'M') : '']
      .filter(Boolean).join(' · '),
    'freezer'
  );
}

export function addLocalPortion(d, id, size, logMove) {
  const m = d.freezerMeals.find(x => x.id === id);
  if (!m) return;
  const small = m.small || 0;
  if (m.portionLocations !== undefined) {
    applyMealLocations(m, addMealLocations(m, size === 'S' ? 0 : 1, size === 'S' ? 1 : 0));
  } else {
    m.portions++;
    m.small = size === 'S' ? small + 1 : small;
  }
  logMove(d, m, 'in', 1, small > 0 || size === 'S' ? 'Größe ' + size : '', 'freezer');
}
