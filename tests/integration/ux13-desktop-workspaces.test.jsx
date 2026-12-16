import { beforeEach, expect, test, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { answerPrompts, click, renderApp, state } from '../helpers.jsx';

beforeEach(() => {
  vi.stubGlobal('matchMedia', query => ({ matches: query === '(min-width: 768px)',
    addEventListener() {}, removeEventListener() {} }));
});

test('pantry product entry is grouped with its own heading and original actions', () => {
  renderApp({}, 'Vorrat');
  const before = state();
  const entry = within(screen.getByRole('region', { name: 'Produkt hinzufügen', exact: true }));
  expect(entry.getByRole('heading', { name: 'Produkt hinzufügen', exact: true })).toBeTruthy();
  expect(entry.getByRole('button', { name: 'Barcode scannen' })).toBeTruthy();
  click(entry.getByRole('button', { name: 'Manuell hinzufügen' }));
  expect(screen.getByRole('heading', { name: 'Produkt manuell hinzufügen' })).toBeTruthy();
  click(screen.getByRole('button', { name: 'Schließen', exact: true }));
  expect(state()).toEqual(before);
});

test('creating a storage location retains the existing category storage contract', () => {
  renderApp({}, 'Vorrat');
  const before = state();
  const prompt = answerPrompts('Fictional pantry shelf');
  click(screen.getByRole('button', { name: 'Lagerort hinzufügen', exact: true }));
  expect(prompt).toHaveBeenCalledWith(expect.stringMatching(/Lagerort/i));
  expect(state().categories).toEqual([...before.categories, { id: expect.any(String), name: 'Fictional pantry shelf' }]);
  expect(state().stock).toEqual(before.stock);
});
