import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import App from '../src/App.jsx';

export const KEY = 'vorratsmanager-v1';

/** Datum (YYYY-MM-DD) in lokaler Zeit, offset in Tagen ab heute */
export const isoDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/** Standard-Testdaten (unabhängig von data/initial-data.json) */
export const fixture = () => ({
  stock: [
    { id: 's1', name: 'Reis', location: 'Schrank 1', closed: 2, opened: 1, unit: 'Packungen' }
  ],
  freezerMeals: [
    { id: 'm1', name: 'Linsen', date: '2026-01-01', portions: 3, location: 'Großer Gefrierschrank' },
    { id: 'm2', name: 'Gulasch', date: '2026-06-01', portions: 4, location: 'Großer Gefrierschrank' }
  ],
  catalog: [
    {
      id: 'c1', name: 'Reis', packSize: 500, unit: 'g', usualPrice: 2, bestPrice: 2,
      targetPrice: 1.6, defaultLocation: 'Schrank 1', priceHistory: []
    }
  ],
  shopping: [],
  freezerLog: []
});

export const seed = (extra = {}) =>
  localStorage.setItem(KEY, JSON.stringify({ ...fixture(), ...extra }));

/** Aktueller gespeicherter Zustand (die App schreibt nach jeder Änderung in localStorage) */
export const state = () => JSON.parse(localStorage.getItem(KEY));

export const goTab = name =>
  fireEvent.click(screen.getByText(name, { selector: 'nav span' }));

export function renderApp(extra, tab) {
  seed(extra);
  const utils = render(<App />);
  if (tab) goTab(tab);
  return utils;
}

export const click = el => fireEvent.click(el);
export const type = (el, value) => fireEvent.change(el, { target: { value } });

/** prompt() nacheinander mit den gegebenen Antworten beantworten */
export function answerPrompts(...answers) {
  const fn = vi.fn();
  answers.forEach(a => fn.mockReturnValueOnce(a));
  fn.mockReturnValue(null);
  vi.stubGlobal('prompt', fn);
  return fn;
}

export const mealCard = name =>
  screen.getByText(name, { selector: 'b.plan-name' }).closest('.meal-card');

export const buttonIn = (root, text) =>
  [...root.querySelectorAll('button')].find(
    b => b.textContent.includes(text) || b.title === text
  );

/** Label-Text -> zugehöriges Input-Element */
export const field = label =>
  screen.getByText(label, { selector: 'label' }).querySelector('input, select, textarea');
