import { expect, test } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../../src/App.jsx';
import { goExpandedInventoryTab as goTab, renderApp, state } from '../helpers.jsx';

const placement = { date: '2026-01-01', location: 'Großer Gefrierschrank', small: 0 };
const freezerMeals = [
  { id: 'm1', name: 'Lasagne', portions: 12, ...placement },
  { id: 'm2', name: 'Linseneintopf', portions: 8, ...placement },
  { id: 'peas', name: 'TK Erbsen', portions: 4, ...placement }
];
const portions = () => within(screen.getByRole('button', { name: /Eingefrorene Portionen/ })).getByText(/^(20|24)$/);

test('marks old frozen portions as ingredients without changing their quantities or counting them as meals', () => {
  const view = renderApp({ freezerMeals, stock: [], cooks: [], plan: [] });
  expect(portions().textContent).toBe('24');
  goTab('Gefrierschrank');
  fireEvent.click(screen.getByRole('button', { name: 'Details: TK Erbsen' }));
  fireEvent.click(within(screen.getByText('TK Erbsen', { selector: 'b.plan-name' }).closest('.meal-card')).getByRole('button', { name: 'Bearbeiten' }));
  fireEvent.change(screen.getByLabelText('Eintrag in TK'), { target: { value: 'ingredient' } });
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(screen.getByText('Zutat', { exact: true })).toBeTruthy();
  expect(state().freezerMeals.find(item => item.id === 'peas')).toMatchObject({
    freezerItemType: 'ingredient', portions: 4, location: placement.location
  });
  goTab('Übersicht');
  expect(portions().textContent).toBe('20');
  view.unmount();
  render(<App/>);
  expect(portions().textContent).toBe('20');
});

test('creates an ingredient entry in TK without consuming stock or increasing prepared portions', () => {
  renderApp({ freezerMeals: freezerMeals.slice(0, 2), cooks: [], plan: [] });
  goTab('Gefrierschrank');
  fireEvent.click(screen.getByRole('button', { name: 'Zubereitung erfassen' }));
  fireEvent.change(screen.getByLabelText('Name des Gerichts'), { target: { value: 'TK Erbsen' } });
  fireEvent.change(screen.getByLabelText('Eintrag in TK'), { target: { value: 'ingredient' } });
  fireEvent.click(screen.getByRole('button', { name: 'Zutat speichern' }));
  expect(state().freezerMeals.find(item => item.name === 'TK Erbsen')).toMatchObject({ freezerItemType: 'ingredient', portions: 1 });
  expect(state().stock[0].closed).toBe(2);
  goTab('Übersicht');
  expect(portions().textContent).toBe('20');
});
