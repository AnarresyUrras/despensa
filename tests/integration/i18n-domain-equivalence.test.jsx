import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import App from '../../src/App.jsx';
import { resolveSyncStatus } from '../../src/components/ui/syncStatus.js';
import { createI18n } from '../../src/i18n/index.js';
import { localePreferenceKey } from '../../src/i18n/localePreference.js';
import { de } from '../../src/i18n/locales/de.js';
import { expandInventoryGroups, isoDay, seed, state } from '../helpers.jsx';

const es = {
  shell: { 'nav.stock': 'Despensa', 'nav.shopping': 'Lista de compra' },
  inventory: { 'quantity.consumeNamedClosed': 'Consumir paquete cerrado: {name}' },
  recipes: { 'weekly.heading': 'Cocina de la semana', 'weekly.slot': 'Cocinar {slot}' },
  mealPlan: { heading: 'Plan de comidas', add: 'Planificar comida', 'picker.save': 'Guardar plan' },
  sync: { 'status.pending': 'Cambios pendientes', 'status.failed': 'Error de sincronización' }
};
const catalogs = createI18n({ de, es }, { strict: true });

function exercise(locale) {
  seed({ shopping: [{ id: 'list-1', name: 'Fictional beans {count}', qty: 2, done: false }] });
  localStorage.setItem(localePreferenceKey(null), locale);
  const spanish = locale === 'es';
  const page = render(<App localeCatalogs={catalogs}/>);
  const nav = () => within(screen.getByRole('navigation', { name: 'Hauptnavigation' }));
  const go = name => fireEvent.click(nav().getByRole('button', { name, exact: true }));
  expect(screen.getByRole('heading', { name: spanish ? 'Cocina de la semana' : 'Kochplan für die Woche' })).toBeTruthy();
  const planner = within(screen.getByRole('region', { name: spanish ? 'Plan de comidas' : 'Essensplan' }));
  fireEvent.click(planner.getByText(spanish ? 'Planificar comida' : 'Essen planen'));
  fireEvent.click(screen.getByText('Linsen', { selector: 'b' }).closest('button'));
  fireEvent.click(screen.getByRole('button', { name: spanish ? 'Guardar plan' : 'Speichern' }));
  go(spanish ? 'Despensa' : 'Vorrat');
  expandInventoryGroups();
  fireEvent.click(screen.getByRole('button', { name: spanish ? 'Consumir paquete cerrado: Reis' : 'Geschlossene Packung verbrauchen: Reis' }));
  go(spanish ? 'Lista de compra' : 'Einkaufsliste');
  fireEvent.click(document.querySelector('.check'));
  const { stock, plan, shopping, freezerMeals, purchases } = state();
  page.unmount();

  const reloaded = render(<App localeCatalogs={catalogs}/>);
  expect(document.documentElement.lang).toBe(locale);
  const saved = state();
  expect(saved).toMatchObject({ stock, plan, shopping, freezerMeals, purchases });
  reloaded.unmount();
  return { stock, plan, shopping, freezerMeals, purchases };
}

test('German and fixture Spanish produce the same inventory, meal reservation and shopping records after reload', () => {
  vi.setSystemTime(new Date(2026, 11, 20, 12));
  try {
    const german = exercise('de');
    expect(german.stock[0]).toMatchObject({ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 1 });
    expect(german.plan[0]).toMatchObject({ id: 'plan:' + isoDay(0), mealId: 'm1', portions: 2 });
    expect(german.shopping[0]).toMatchObject({ id: 'list-1', name: 'Fictional beans {count}', qty: 2, done: true });
    expect(exercise('es')).toEqual(german);
  } finally {
    vi.useRealTimers();
  }
});

test('locale changes only sync status copy, not classification of pending and failed writes', () => {
  const ready = { cloudEnabled: true, cloudReady: true, household: { id: 'test-household' } };
  const german = catalogs.forLocale('de').t;
  const spanish = catalogs.forLocale('es').t;
  for (const [flags, kind, expected] of [
    [{ adjustmentPending: true }, 'pending', 'Cambios pendientes'],
    [{ adjustmentPending: true, outboxOutcome: 'conflict' }, 'error', 'Error de sincronización']
  ]) {
    expect(resolveSyncStatus({ ...ready, ...flags }, german).kind).toBe(kind);
    expect(resolveSyncStatus({ ...ready, ...flags }, spanish)).toEqual({ kind, label: expected });
  }
});
