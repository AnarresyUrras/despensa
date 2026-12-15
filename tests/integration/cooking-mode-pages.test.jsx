import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CookingModeView } from '../../src/features/cooking-mode/CookingModeView.jsx';

const meal = {
  id: 'cook-pages', name: 'Fictional stew', recipeServings: 12,
  recipeIngredients: [{ name: 'Beans', qty: 2, unit: 'kg' }, { name: 'Salt', qty: 'to taste' }],
  recipeSteps: ['Soak beans', 'Cook beans', 'Serve stew'],
  recipeText: 'Original full recipe text'
};
const button = name => screen.getByRole('button', { name, exact: true });

describe('COOK-01: single-step cooking pages', () => {
  test('shows only the active step and focuses the new page when navigating', () => {
    render(<CookingModeView meal={meal} onClose={() => {}}/>);
    expect(screen.getByText('Soak beans')).toBeTruthy();
    expect(screen.queryByText('Cook beans')).toBeNull();
    expect(screen.queryByText(meal.recipeText)).toBeNull();
    fireEvent.click(button('Weiter'));
    expect(screen.queryByText('Soak beans')).toBeNull();
    expect(document.activeElement).toBe(screen.getByText('Cook beans'));
    fireEvent.click(button('Zurück'));
    expect(screen.queryByText('Cook beans')).toBeNull();
    expect(screen.getByText('Soak beans')).toBeTruthy();
  });

  test('closes the overview on next, previous and direct selection', () => {
    render(<CookingModeView meal={meal} onClose={() => {}}/>);
    fireEvent.click(button('Übersicht'));
    expect(button('Schritt 3: Serve stew')).toBeTruthy();
    fireEvent.click(button('Weiter'));
    expect(screen.queryByRole('button', { name: 'Schritt 3: Serve stew' })).toBeNull();
    expect(screen.getByText('Cook beans')).toBeTruthy();
    fireEvent.click(button('Übersicht'));
    fireEvent.click(button('Zurück'));
    expect(button('Übersicht').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button('Übersicht'));
    fireEvent.click(button('Schritt 3: Serve stew'));
    expect(screen.getByText('Serve stew')).toBeTruthy();
    expect(screen.queryByText('Soak beans')).toBeNull();
    expect(button('Übersicht').getAttribute('aria-expanded')).toBe('false');
  });

  test('rounds displayed scaled quantities without modifying the recipe', () => {
    render(<CookingModeView meal={meal} onClose={() => {}}/>);
    fireEvent.click(button('Zutaten'));
    for (let i = 0; i < 11; i++) fireEvent.click(button('Portion reduzieren'));
    expect(screen.getByText('0,17 kg')).toBeTruthy();
    expect(screen.getByText(/to taste/)).toBeTruthy();
    expect(meal.recipeIngredients[0].qty).toBe(2);
    for (let i = 0; i < 11; i++) fireEvent.click(button('Portion hinzufügen'));
    expect(screen.getByText('2 kg')).toBeTruthy();
  });

  test('preserves original text when structured instructions are unavailable', () => {
    render(<CookingModeView meal={{ ...meal, recipeSteps: [] }} onClose={() => {}}/>);
    expect(screen.getByText(meal.recipeText)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Weiter' })).toBeNull();
  });
});
