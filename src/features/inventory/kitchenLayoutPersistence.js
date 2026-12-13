import { assertKitchenLayout } from './kitchenLayoutRules.js';

// One kitchen record per household, regardless of how many walls it contains.
export const KITCHEN_LAYOUT_ID = 'kitchen-layout:household';

// The current snapshot is authoritative. Never replace inventory, categories or
// history with the snapshot captured when the editor opened.
export function replaceKitchenLayout(current, expected, draft) {
  const layouts = current.kitchenLayouts ?? [];
  if (layouts.length > 1 || JSON.stringify(layouts[0] ?? null) !== JSON.stringify(expected ?? null)) {
    throw new Error('Kitchen layout changed; reopen the editor');
  }
  const layout = assertKitchenLayout({ ...structuredClone(draft), id: KITCHEN_LAYOUT_ID });
  return { ...current, kitchenLayouts: [layout] };
}
