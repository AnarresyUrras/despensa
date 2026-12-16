import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CookingModeView } from '../../src/features/cooking-mode/CookingModeView.jsx';
import { mealCard, renderApp, state, answerPrompts } from '../helpers.jsx';

const meal = {
  id: 'm1', name: 'Fictional soup', date: '2026-01-01', portions: 0,
  location: 'Großer Gefrierschrank', recipeText: 'Keep the original notes.\nDo not split this text.',
  ingredients: [{ stockId: 's1', name: 'Reis', qty: 2 }]
};
const button = name => screen.getByRole('button', { name, exact: true });
const mode = () => screen.getByRole('main', { name: 'Kochmodus' });

describe('COOK-01: dedicated cooking view', () => {
  test('opens a saved recipe without changing inventory and returns to its card', () => {
    renderApp({ freezerMeals: [meal] }, 'Gefrierschrank');
    const before = state();
    
    fireEvent.click(screen.getByRole('button', { name: 'Details: Fictional soup' }));
    fireEvent.click(within(mealCard(meal.name)).getByRole('button', { name: 'Kochmodus starten' }));
    expect(within(mode()).getByRole('heading', { name: meal.name })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Hauptnavigation' })).toBeNull();
    expect(within(mode()).getByText(/Keep the original notes/)).toBeTruthy();
    expect(within(mode()).getByText(/Reis/)).toBeTruthy();
    expect(screen.queryByText(/Schritt 1 von/)).toBeNull();
    expect(state()).toEqual(before);
    fireEvent.click(button('Kochmodus verlassen'));
    expect(screen.queryByRole('main', { name: 'Kochmodus' })).toBeNull();
    const trigger = within(mealCard(meal.name)).getByRole('button', { name: 'Kochmodus starten' });
    expect(document.activeElement).toBe(trigger);
    expect(state()).toEqual(before);
  });

  test('opens from the weekly cooking slot without marking it cooked', () => {
    renderApp({ freezerMeals: [meal], cooks: [{ id: 'cook:1', slot: 1, mealId: meal.id, instanceId: 'fictional' }] }, 'Übersicht');
    const before = state();
    
    fireEvent.click(within(screen.getByRole('article', { name: 'Kochen 1' })).getByRole('button', { name: 'Kochmodus starten' }));
    expect(within(mode()).getByRole('heading', { name: meal.name })).toBeTruthy();
    expect(state()).toEqual(before);
    fireEvent.click(button('Kochmodus verlassen'));
    expect(state()).toEqual(before);
    expect(within(screen.getByRole('article', { name: 'Kochen 1' })).getByRole('button', { name: 'Gekocht' })).toBeTruthy();
  });

  test('prefills the cooked yield from Kochmodus and deducts scaled stock independently of frozen portions', () => {
    const structured = { ...meal, recipeServings: 4, recipeSteps: ['Cook rice'],
      recipeIngredients: [{ name: 'Reis', qty: 1000, unit: 'g' }] };
    renderApp({ freezerMeals: [structured],
      stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 3, opened: 0, packSize: 500, packUnit: 'g', unit: 'Packungen' }],
      cooks: [{ id: 'cook:1', slot: 1, mealId: meal.id, instanceId: 'fictional' }] }, 'Übersicht');
    fireEvent.click(within(screen.getByRole('article', { name: 'Kochen 1' })).getByRole('button', { name: 'Kochmodus starten' }));
    fireEvent.click(button('Zutaten'));
    fireEvent.click(button('Portion reduzieren'));
    fireEvent.click(button('Portion reduzieren'));
    fireEvent.click(button('Kochmodus verlassen'));
    answerPrompts('2', '1', '0');
    fireEvent.click(button('Gekocht'));
    expect(globalThis.prompt).toHaveBeenNthCalledWith(1, expect.stringContaining('insgesamt'), '2');
    expect(state().stock[0].closed).toBe(2);
    expect(state().freezerMeals[0]).toMatchObject({ portions: 1, recipeServings: 4, recipeIngredients: structured.recipeIngredients });
    expect(state().cooks).toEqual([]);
  });

  test('navigates explicit steps with bounded previous and next actions', () => {
    render(<CookingModeView meal={{ ...meal, recipeSteps: ['First step', 'Second step'] }} onClose={() => {}}/>);
    expect(screen.getByText('Schritt 1 von 2')).toBeTruthy();
    expect(screen.getByText('First step')).toBeTruthy();
    expect(button('Zurück').disabled).toBe(true);
    fireEvent.click(button('Weiter'));
    expect(screen.getByText('Schritt 2 von 2')).toBeTruthy();
    expect(screen.getByText('Second step')).toBeTruthy();
    expect(button('Weiter').disabled).toBe(true);
    fireEvent.click(button('Zurück'));
    expect(screen.getByText('First step')).toBeTruthy();
  });

  test('offers the available PDF, photo and public recipe link without fabricated steps', () => {
    render(<CookingModeView meal={{ ...meal, recipeText: '', pdfPath: 'fixture/pdf', photoPath: 'fixture/photo', recipeUrl: 'https://example.invalid/recipe' }}
      fileUrls={{ 'fixture/pdf': 'https://example.invalid/pdf', 'fixture/photo': 'https://example.invalid/photo' }} onClose={() => {}}/>);
    expect(screen.getByRole('link', { name: 'Rezept (PDF) öffnen' }).getAttribute('href')).toBe('https://example.invalid/pdf');
    expect(screen.getByRole('link', { name: 'Rezept-Link öffnen' }).getAttribute('href')).toBe('https://example.invalid/recipe');
    expect(screen.getByRole('img', { name: 'Rezeptfoto' }).getAttribute('src')).toBe('https://example.invalid/photo');
    expect(screen.queryByText(/Schritt 1 von/)).toBeNull();
  });

  test('explains unavailable attachments and does not render unsafe recipe links', () => {
    render(<CookingModeView meal={{ ...meal, recipeText: '', ingredients: [], pdfPath: 'fixture/pdf', recipeUrl: 'javascript:alert(1)' }} onClose={() => {}}/>);
    expect(screen.getByText('PDF derzeit nicht verfügbar.')).toBeTruthy();
    expect(screen.getByText('Keine Zutaten hinterlegt.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Rezept-Link öffnen' })).toBeNull();
    expect(screen.getByText('Keine Kochanleitung hinterlegt.')).toBeTruthy();
  });
});
