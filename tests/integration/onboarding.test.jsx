import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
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
    ['Rezepte entdecken', 'Gefrierbestand'],
    ['Einkaufsliste kennenlernen', 'Einkaufsliste']
  ]) {
    open(title);
    expect(screen.getByRole('heading', { name: heading, exact: true })).toBe(document.activeElement);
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
