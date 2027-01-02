import { expect, test } from 'vitest';
import { defaultTranslator, createI18n } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';
import { pantryLocationOptions } from '../../src/features/inventory/pantryLocationOptions.js';
import { STOCK_FREEZER_OPTION } from '../../src/domain/stockFreezerPlacement.js';
import { locationRenameError } from '../../src/domain/pantryLocationRename.js';

const locations = [{ id: 'a', name: 'Schrank 1' }, { id: 'b', name: 'Keller' }, { id: 'f', name: 'Gefrierschrank' }];
const layout = { walls: [{ id: 'wall', name: 'Wand A', furniture: [{ id: 'cab', name: 'Schrank', locationId: 'a' }] }] };
const layouts = [{ compartments: [{ id: 'freezer-box:1' }] }];
const options = kitchen => pantryLocationOptions(locations, layouts, kitchen, defaultTranslator.t);

test('mapped names are derived from current wall and furniture names; missing layout is usable', () => {
  expect(options(layout)[0].options).toEqual([{ id: 'a', name: 'Wand A – Schrank · Schrank 1' }]);
  const renamed = structuredClone(layout);
  renamed.walls[0].name = 'Wand B';
  renamed.walls[0].furniture[0].name = 'Neuer Unterschrank';
  expect(options(renamed)[0].options).toEqual([{ id: 'a', name: 'Wand B – Neuer Unterschrank · Schrank 1' }]);
  expect(options(undefined)[0]).toEqual({ id: 'unmapped', label: 'Ohne Zuordnung', options: [locations[1], locations[0]] });
  expect(options(layout)[2].options).toEqual([{ id: 'f', name: 'Gefrierschrank (ohne Box)' }, { id: STOCK_FREEZER_OPTION, name: 'Tiefkühlfach (TK)' }]);
});

test('groups by saved walls, alphabetizes wall groups and cabinet choices, and never duplicates shared IDs', () => {
  const choices = [
    { id: 'oven10', name: 'Ten' }, { id: 'aloneZ', name: 'Zubehör' }, { id: 'front', name: 'Front' },
    { id: 'oven2', name: 'Two' }, { id: 'shared', name: 'Shared' }, { id: 'aloneA', name: 'Apfel' }, locations[2]
  ];
  const wall = (name, furniture) => ({ name, furniture: furniture.map(([locationId, name]) => ({ locationId, name })) });
  const plan = { walls: [wall('Ofen Wand', [['oven10', 'Schrank 10'], ['oven2', 'Schrank 2'], ['shared', 'Regal']]),
    wall('Front Wand', [['front', 'Frutero'], ['shared', 'Regal']])] };
  const before = structuredClone({ choices, plan });
  const groups = pantryLocationOptions(choices, layouts, plan, defaultTranslator.t, 'de');
  expect(groups.map(g => g.label)).toEqual(['Front Wand', 'Front Wand / Ofen Wand', 'Ofen Wand', 'Ohne Zuordnung', 'Tiefkühlung']);
  expect(groups.map(g => g.options.map(x => x.id))).toEqual([
    ['front'], ['shared'], ['oven2', 'oven10'], ['aloneA', 'aloneZ'], ['f', STOCK_FREEZER_OPTION]
  ]);
  expect(groups.flatMap(g => g.options).filter(x => x.id === 'shared')).toHaveLength(1);
  expect({ choices, plan }).toEqual(before);
});

test('keeps German fallback and never treats submitted names as translation keys', () => {
  const t = createI18n({ de, es: { inventory: { 'location.unmapped': 'Sin asignar' } } }).forLocale('es').t;
  expect(pantryLocationOptions(locations, [], layout, t)[0].options[0].name).toBe('Wand A – Schrank · Schrank 1');
  expect(pantryLocationOptions(locations, [], layout, t)[1].label).toBe('Sin asignar');
});

test('rejects stale drafts, duplicates, reserved system locations and unsafe v1 aliases', () => {
  const req = name => ({ locationId: 'a', expectedName: 'Schrank 1', name });
  expect(locationRenameError(locations, req(' Keller '))).toBe('inventory.actions.duplicateLocation');
  expect(locationRenameError(locations, req(''))).toBe('inventory.location.renameBlank');
  expect(locationRenameError(locations, req('Gefrierschrank'))).toBe('inventory.location.renameReserved');
  expect(locationRenameError(locations, req('Despensa'), { legacy: true })).toBe('inventory.location.renameReserved');
  expect(locationRenameError(locations, req('Despensa'))).toBeNull();
  expect(locationRenameError(locations, { ...req('New'), expectedName: 'Old' })).toBe('inventory.location.renameChanged');
});
