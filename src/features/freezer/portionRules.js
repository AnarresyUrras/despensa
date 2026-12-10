export function takeLocalPortion(d, id, size, logMove) {
  const m = d.freezerMeals.find(x => x.id === id);
  if (!m || m.portions <= 0) return;
  const small = Math.min(m.small || 0, m.portions);
  const medium = m.portions - small;
  if (size === 'S' && small <= 0) return;
  if (size === 'M' && medium <= 0) return;
  const useS = size ? size === 'S' : medium <= 0;
  const mixed = small > 0;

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
  m.portions++;
  m.small = size === 'S' ? small + 1 : small;
  logMove(d, m, 'in', 1, small > 0 || size === 'S' ? 'Größe ' + size : '', 'freezer');
}
