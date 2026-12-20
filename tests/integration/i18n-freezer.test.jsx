import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createI18n, createLocaleFormatters } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';
import { CookingFreezerDialog } from '../../src/features/freezer/CookingFreezerDialog.jsx';
import { FreezerInventoryBoard } from '../../src/features/freezer/FreezerInventoryBoard.jsx';
import { FreezerInventoryFilters } from '../../src/features/freezer/FreezerInventoryFilters.jsx';
import { FreezerLayoutView } from '../../src/features/freezer/FreezerLayoutView.jsx';
import { FreezerLocale } from '../../src/features/freezer/freezerLocale.js';
import { FreezerLocationPicker } from '../../src/features/freezer/FreezerLocationPicker.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

const es = { freezer: {
  'filter.label': 'Filtrar existencias',
  'filter.status': 'Estado',
  'filter.emptyCount': 'Vacíos ({count})',
  'item.ingredient': 'Ingrediente',
  'item.ingredientCount': { one: '{formattedCount} ingrediente', other: '{formattedCount} ingredientes' },
  'item.amount': '{amount} {unit}',
  'layout.summary': '{boxes} cajas · {portions} raciones',
  'layout.levelNumber': 'Nivel {index}',
  'layout.lower': 'Nivel inferior',
  'layout.moveMeal': 'Trasladar plato',
  'location.freezerInPlan': 'Congelador en el plano',
  'location.chooseNamedBox': 'Elegir caja: {name}',
  'cooking.choose': 'Elegir congelador',
  'cooking.chooseNamedBox': 'Elegir compartimento: {name}',
  'cooking.confirm': 'Confirmar congelación'
} };
const locale = () => ({
  t: createI18n({ de, es }, { strict: true }).forLocale('es-ES').t,
  formats: createLocaleFormatters('es-ES')
});
const layouts = () => [
  createFreezerLayout({ name: 'User freezer {name}', levels: 2, rows: 1, columns: 1 }),
  createFreezerLayout({ name: 'Second freezer', levels: 1, rows: 1, columns: 1 })
];
const dish = layout => Object.freeze({
  id: 'm1', name: 'User dish {count}', portions: 3, small: 1,
  date: '2026-01-03', location: layout.name, box: layout.compartments[0].id
});

describe('I18N-06 freezer presentation', () => {
  test('localizes a box picker without changing its layout or compartment selection contract', () => {
    const [layout] = layouts();
    const onChange = vi.fn();
    render(<FreezerLocationPicker {...locale()} layouts={[layout]} visualOnly onChange={onChange}/>);
    expect(screen.getByRole('group', { name: 'Congelador en el plano' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Nivel inferior' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Elegir caja: ' + layout.compartments[1].name }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ location: layout.name, box: layout.compartments[1].id });
  });

  test('keeps ingredients out of portion totals and retains user names in localized stock', () => {
    const [layout] = layouts();
    const meal = dish(layout);
    const stock = { id: 'stock:1', name: 'User ingredient {name}', closed: 1, opened: 0,
      packSize: 123.5, packUnit: 'g', freezerBoxId: layout.compartments[0].id };
    render(<FreezerLocale.Provider value={locale()}>
      <FreezerInventoryBoard layouts={[layout]} meals={[meal]} stock={[stock]} isEditing={() => false}
        revealMatches renderMeal={entry => <b>{entry.meal.name}</b>}/>
    </FreezerLocale.Provider>);
    expect(screen.getByText('2 cajas · 3 raciones · 1 ingrediente')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Nivel 1' })).toBeTruthy();
    expect(screen.getByText(meal.name)).toBeTruthy();
    expect(screen.getByText(stock.name)).toBeTruthy();
    expect(screen.getByText(/Ingrediente · 123,5 g/)).toBeTruthy();
  });

  test('keeps the existing empty status code in a localized filter', () => {
    const setMealStatus = vi.fn();
    render(<FreezerLocale.Provider value={locale()}>
      <FreezerInventoryFilters meals={[{ id: 'empty', portions: 0 }]} layouts={[]} mealStatus="all"
        mealCat="" mealSort="age" location="all" setMealStatus={setMealStatus}/>
    </FreezerLocale.Provider>);
    const group = within(screen.getByRole('group', { name: 'Estado' }));
    fireEvent.click(group.getByRole('button', { name: 'Vacíos (1)' }));
    expect(setMealStatus).toHaveBeenCalledExactlyOnceWith('empty');
  });

  test('passes exact source, destination and M/S counts from the localized move form', () => {
    const [first, second] = layouts();
    const meal = dish(first);
    const onTransfer = vi.fn();
    render(<FreezerLocale.Provider value={locale()}>
      <FreezerLayoutView layouts={[first, second]} meals={[meal]} update={vi.fn()} setMessage={vi.fn()}
        onTransferPortions={onTransfer}/>
    </FreezerLocale.Provider>);
    fireEvent.click(screen.getByRole('button', { name: /User dish.*zuordnen/ }));
    const move = within(screen.getByRole('form', { name: 'Trasladar plato' }));
    fireEvent.click(move.getByRole('button', { name: second.name }));
    fireEvent.click(move.getByRole('button', { name: 'Elegir caja: ' + second.compartments[0].name }));
    fireEvent.click(move.getByRole('button', { name: 'Speichern' }));
    expect(onTransfer).toHaveBeenCalledExactlyOnceWith(meal,
      { location: first.name, box: first.compartments[0].id, medium: 2, small: 1 },
      { location: second.name, box: second.compartments[0].id }, { medium: 2, small: 1 }, expect.any(Function));
    expect(meal.box).toBe(first.compartments[0].id);
  });

  test('freezing a recipe sends IDs rather than translated labels', () => {
    const [layout] = layouts();
    const onConfirm = vi.fn();
    render(<CookingFreezerDialog {...locale()} details={{ mealName: 'User dish', medium: 2, small: 1 }}
      layouts={[layout]} onClose={vi.fn()} onConfirm={onConfirm}/>);
    const dialog = within(screen.getByRole('dialog', { name: 'Elegir congelador' }));
    expect(dialog.getByRole('button', { name: 'Confirmar congelación' }).disabled).toBe(true);
    fireEvent.click(dialog.getByRole('button', { name: 'Elegir compartimento: ' + layout.compartments[0].name }));
    fireEvent.click(dialog.getByRole('button', { name: 'Confirmar congelación' }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({ layoutId: layout.id, boxId: layout.compartments[0].id });
  });
});
