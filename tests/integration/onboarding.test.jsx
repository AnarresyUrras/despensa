import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { i18n } from '../../src/i18n/index.js';
import App from '../../src/App.jsx';
import { fixture, KEY, seed, state } from '../helpers.jsx';
import { useOnboarding } from '../../src/features/onboarding/useOnboarding.js';
import { createOnboardingScope, onboardingStorageKey } from '../../src/features/onboarding/onboardingProgress.js';

const localKey = onboardingStorageKey(createOnboardingScope({ mode: 'local' }));
const stored = () => JSON.parse(localStorage.getItem(localKey))?.progress;
const button = name => screen.getByRole('button', { name, exact: true });
const inGuide = () => within(screen.getByRole('region', { name: 'Erste Schritte' }));
const navigation = name => within(screen.getByRole('navigation', { name: 'Hauptnavigation' })).getByRole('button', { name, exact: true });
const open = title => fireEvent.click(inGuide().getByRole('button', { name: title + ' öffnen' }));

test('first demo visit is voluntary; skip, reload, resume and restart only change guide preference', () => {
  const view = render(<App/>);
  const before = state();
  expect(inGuide().getByText(/fiktiven Beispieldaten/)).toBeTruthy();
  expect(stored()).toBeUndefined();
  fireEvent.click(button('Anleitung starten'));
  expect(stored()).toEqual({ status: 'active', steps: {} });
  expect(screen.getByRole('heading', { name: 'Erste Schritte' })).toBe(document.activeElement);
  fireEvent.click(inGuide().getByRole('button', { name: 'Küche erkunden überspringen' }));
  expect(stored().steps).toEqual({ kitchen: 'skipped' });
  view.unmount();
  const next = render(<App/>);
  expect(inGuide().getByText('Übersprungen')).toBeTruthy();
  fireEvent.click(button('Anleitung ausblenden'));
  expect(screen.queryByRole('region', { name: 'Erste Schritte' })).toBeNull();
  expect(stored()).toEqual({ status: 'dismissed', steps: { kitchen: 'skipped' } });
  next.unmount();
  render(<App/>);
  expect(screen.queryByRole('region', { name: 'Erste Schritte' })).toBeNull();
  fireEvent.click(navigation('Einstellungen'));
  fireEvent.click(button('Anleitung fortsetzen'));
  expect(inGuide().getByText('Übersprungen')).toBeTruthy();
  fireEvent.click(navigation('Einstellungen'));
  fireEvent.click(button('Anleitung neu starten'));
  expect(stored()).toEqual({ status: 'active', steps: {} });
  expect(state()).toEqual(before);
});

test('manual product navigation uses the existing form and marks completion only on successful persistence', async () => {
  const view = render(<App/>);
  fireEvent.click(button('Anleitung starten'));
  open('Erstes Produkt im Vorrat');
  const entry = screen.getByRole('region', { name: 'Produkt hinzufügen' });
  expect(entry).toBe(document.activeElement);
  expect(within(entry).getByRole('button', { name: 'Barcode scannen' })).toBeTruthy();
  expect(screen.queryByRole('form', { name: 'Produkt manuell hinzufügen' })).toBeNull();
  fireEvent.click(within(entry).getByRole('button', { name: 'Manuell hinzufügen' }));
  const manual = within(screen.getByRole('form', { name: 'Produkt manuell hinzufügen' }));
  const input = manual.getByLabelText('Produkt');
  expect(document.activeElement).toBe(input);
  const before = state();
  fireEvent.change(input, { target: { value: 'Fictional beans' } });
  const original = Storage.prototype.setItem;
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function(key, value) {
    if (key === KEY) throw new Error('Fictional storage failure');
    return original.call(this, key, value);
  });
  try {
    fireEvent.click(manual.getByRole('button', { name: 'Im Bestand speichern' }));
    expect(stored().steps).toEqual({});
    expect(state()).toEqual(before);
    expect(input.value).toBe('Fictional beans');
  } finally { spy.mockRestore(); }

  fireEvent.click(manual.getByRole('button', { name: 'Im Bestand speichern' }));
  await waitFor(() => expect(stored().steps.firstProduct).toBe('completed'));
  expect(state().stock.some(product => product.name === 'Fictional beans')).toBe(true);
  fireEvent.click(button('Zurück zur Anleitung'));
  expect(inGuide().getByText('Abgeschlossen')).toBeTruthy();
  view.unmount();
  render(<App/>);
  expect(inGuide().getByText('Abgeschlossen')).toBeTruthy();
});

test('an established local household is not prompted to recreate anything', () => {
  seed(fixture());
  render(<App/>);
  const before = state();
  expect(screen.queryByRole('region', { name: 'Erste Schritte' })).toBeNull();
  fireEvent.click(navigation('Einstellungen'));
  fireEvent.click(button('Anleitung starten'));
  open('Erstes Produkt im Vorrat');
  fireEvent.click(button('Vorhandenen Vorrat angesehen'));
  expect(stored().steps.firstProduct).toBe('completed');
  expect(state()).toEqual(before);
});

test('guide visits use real existing kitchen/freezer/recipe/shopping screens without writing data', () => {
  render(<App/>);
  const before = state();
  fireEvent.click(button('Anleitung starten'));
  for (const [title, heading] of [
    ['Lagerorte kennenlernen', 'Vorrat'],
    ['Küche erkunden', 'Vorrat'],
    ['Gefrierschrank organisieren', 'Gefrierbestand'],
    ['Rezepte entdecken', 'Rezepte'],
    ['Einkaufsliste kennenlernen', 'Einkaufsliste']
  ]) {
    open(title);
    expect(screen.getByRole('heading', { name: heading, exact: true })).toBe(document.activeElement);
    if (title === 'Küche erkunden') {
      expect(screen.getByRole('button', { name: 'Küchenlayout bearbeiten' })).toBeTruthy();
      expect(screen.getByText('Beispielansicht – noch nicht eingerichtet. Deine Lagerorte sind noch nicht zugeordnet.')).toBeTruthy();
    }
    fireEvent.click(button('Angesehen'));
    fireEvent.click(button('Zurück zur Anleitung'));
  }
  expect(stored().steps).toEqual({
    locations: 'completed', kitchen: 'completed', freezer: 'completed', recipes: 'completed', shopping: 'completed'
  });
  fireEvent.click(inGuide().getByRole('button', { name: 'Erstes Produkt im Vorrat überspringen' }));
  expect(stored().status).toBe('finished');
  expect(screen.queryByRole('region', { name: 'Erste Schritte' })).toBeNull();
  expect(state()).toEqual(before);
});

test('a failed onboarding preference save does not alter household data or stop this session', () => {
  render(<App/>);
  const before = state();
  const original = Storage.prototype.setItem;
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function(key, value) {
    if (key === localKey) throw new Error('Fictional storage failure');
    return original.call(this, key, value);
  });
  try {
    fireEvent.click(button('Anleitung starten'));
    expect(inGuide().getByRole('alert').textContent).toContain('Fortschritt konnte');
    expect(inGuide().getByRole('button', { name: 'Küche erkunden überspringen' })).toBeTruthy();
    expect(state()).toEqual(before);
  } finally { spy.mockRestore(); }
});

const cloudProps = {
  cloudEnabled: true, verified: true, projectUrl: 'https://fictional.example',
  userId: '00000000-0000-4000-8000-000000000001',
  householdId: '00000000-0000-4000-8000-000000000002', sessionVersion: 1
};

test('a stale callback cannot cross an account, household, offline or session boundary', () => {
  const { result, rerender } = renderHook(props => useOnboarding(props), { initialProps: cloudProps });
  act(() => result.current.change({ type: 'start' }));
  const firstKey = result.current.key;
  const oldCompletion = result.current.change;
  rerender({ ...cloudProps, verified: false });
  expect(result.current.key).toBeNull();
  act(() => oldCompletion({ type: 'complete', step: 'firstProduct' }));
  expect(JSON.parse(localStorage.getItem(firstKey)).progress.steps).toEqual({});
  const other = { ...cloudProps, userId: '00000000-0000-4000-8000-000000000003', sessionVersion: 2 };
  rerender(other);
  expect(result.current.progress.status).toBe('notStarted');
  act(() => result.current.change({ type: 'start' }));
  act(() => oldCompletion({ type: 'complete', step: 'firstProduct' }));
  expect(result.current.progress.steps).toEqual({});
  rerender({ ...other, householdId: '00000000-0000-4000-8000-000000000004' });
  expect(result.current.progress.status).toBe('notStarted');
  rerender({ ...cloudProps, sessionVersion: 3 });
  expect(result.current.progress.status).toBe('active');
  expect(result.current.progress.steps).toEqual({});
  act(() => oldCompletion({ type: 'complete', step: 'firstProduct' }));
  expect(result.current.progress.steps).toEqual({});
});

test.each(['de', 'es', 'en'])('the %s sample recipe uses real cooking mode without changing stock', locale => {
  localStorage.setItem('squiroo:locale:v1:guest', locale);
  const { t } = i18n.forLocale(locale);
  render(<App/>);
  const before = state();
  fireEvent.click(button(t('onboarding.start')));
  fireEvent.click(button(t('onboarding.openStep', { title: t('onboarding.steps.recipes.title') })));
  expect(screen.getByRole('heading', { name: t('recipes.library.heading'), exact: true })).toBe(document.activeElement);
  expect(screen.getByRole('button', { name: t('shell.nav.recipes'), exact: true }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('heading', { name: t('onboarding.demo.recipeName') })).toBeTruthy();
  fireEvent.click(button(t('onboarding.demo.start')));
  fireEvent.click(button(t('recipes.cook.exit')));
  expect(stored().steps.recipes).toBeUndefined();
  expect(button(t('onboarding.demo.start'))).toBe(document.activeElement);
  expect(state()).toEqual(before);
  fireEvent.click(button(t('onboarding.demo.start')));
  expect(screen.getByRole('main', { name: t('recipes.cook.heading') })).toBeTruthy();
  expect(screen.getByText(t('onboarding.demo.step1'))).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(t('onboarding.demo.pasta')) }));
  fireEvent.click(button(t('recipes.cook.moreServings')));
  fireEvent.click(button(t('recipes.cook.next')));
  expect(screen.getByText(t('onboarding.demo.step2'))).toBeTruthy();
  fireEvent.click(button(t('recipes.cook.next')));
  fireEvent.click(button(t('onboarding.demo.finish')));
  expect(stored().steps.recipes).toBe('completed');
  expect(screen.getByRole('heading', { name: t('recipes.library.heading'), exact: true })).toBeTruthy();
  expect(screen.getByRole('heading', { name: t('onboarding.demo.recipeName') })).toBeTruthy();
  expect(button(t('onboarding.demo.start'))).toBe(document.activeElement);
  fireEvent.click(button(t('onboarding.back')));
  fireEvent.click(button(t('shell.nav.recipes')));
  expect(screen.queryByRole('heading', { name: t('onboarding.demo.recipeName') })).toBeNull();
  expect(state()).toEqual(before);
});

test('Spanish product validation and default names do not rewrite stored location names', () => {
  localStorage.setItem('squiroo:locale:v1:guest', 'es');
  const { t } = i18n.forLocale('es');
  render(<App/>);
  fireEvent.click(button(t('onboarding.start')));
  fireEvent.click(button(t('onboarding.openStep', { title: t('onboarding.steps.firstProduct.title') })));
  fireEvent.click(button(t('inventory.entry.manualButton')));
  const form = within(screen.getByRole('form', { name: t('inventory.entry.manualTitle') }));
  const input = form.getByLabelText(t('inventory.form.product'), { exact: true });
  fireEvent.invalid(input);
  expect(input.validationMessage).toBe(t('inventory.validation.requiredField'));
  fireEvent.input(input, { target: { value: 'Arroz' } });
  expect(input.validationMessage).toBe('');
  expect(form.getByRole('option', { name: 'Armario 1' }).value).toBe('cat:schrank-1');
  expect(form.getByRole('option', { name: 'Envases' }).value).toBe('Packungen');
  expect(state().categories.find(location => location.id === 'cat:schrank-1').name).toBe('Schrank 1');
});

test('Spanish freezer editor uses localized proposals without storing unsaved layouts', () => {
  localStorage.setItem('squiroo:locale:v1:guest', 'es');
  const { t } = i18n.forLocale('es');
  render(<App/>);
  const before = state();
  fireEvent.click(button(t('onboarding.start')));
  fireEvent.click(button(t('onboarding.openStep', { title: t('onboarding.steps.freezer.title') })));
  fireEvent.click(button(t('freezer.layout.create')));
  expect(screen.getByLabelText(t('freezer.layout.name')).value).toBe('Nuevo congelador');
  expect(screen.getByDisplayValue('Caja 1')).toBeTruthy();
  fireEvent.click(button(t('freezer.layout.increment', { label: t('freezer.layout.columns') })));
  expect(screen.getByDisplayValue('Caja 2')).toBeTruthy();
  expect(state()).toEqual(before);
});

test('guided recipe discovery shows an existing library without saving or counting the example', () => {
  seed({ freezerMeals: [{ id: 'm1', name: 'Fictional soup', category: 'Suppe', portions: 0, date: '2026-01-01', recipeSteps: ['Cook carrots'] }] });
  render(<App/>);
  const before = state();
  fireEvent.click(navigation('Einstellungen'));
  fireEvent.click(button('Anleitung starten'));
  open('Rezepte entdecken');
  expect(screen.getByRole('button', { name: /Fictional soup/ })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Meine Rezepte 1' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Beispielrezept: Pasta mit Tomatensauce' })).toBeTruthy();
  fireEvent.click(button('Zurück zur Anleitung'));
  fireEvent.click(navigation('Rezepte'));
  expect(screen.getByRole('button', { name: /Fictional soup/ })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Beispielrezept: Pasta mit Tomatensauce' })).toBeNull();
  expect(state()).toEqual(before);
});
