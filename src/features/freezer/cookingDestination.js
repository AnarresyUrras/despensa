import { defaultTranslator } from '../../i18n/index.js';
export function cookingFreezerChoices(layouts) {
  return layouts.map(layout => ({
    ...layout,
    available: typeof layout.id === 'string' && layout.id.length > 0 &&
      typeof layout.name === 'string' && layout.name.trim().length > 0 &&
      Boolean(layout.compartments?.length)
  }));
}

export function requestCookingDestination(dataRef, details, request, commit, setMessage, t = defaultTranslator.t) {
  const layouts = dataRef.current.freezerLayouts ?? [];
  // Legacy households without configured layouts retain their primary address.
  if ((!details.medium && !details.small) || !layouts.length || !request) return commit();
  return request(details, ({ layoutId, boxId }) => {
    const current = cookingFreezerChoices(dataRef.current.freezerLayouts ?? [])
      .find(layout => layout.id === layoutId && layout.available);
    const box = current?.compartments.find(box => box.id === boxId);
    if (!box) {
      setMessage?.(t('freezer.validation.destinationGone'));
      return false;
    }
    return commit({ freezerLayoutId: current.id, freezerBoxId: box.id,
      address: { location: current.name, box: box.id } });
  });
}
