import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CookingModeView } from '../../src/features/cooking-mode/CookingModeView.jsx';

const meal = {
  id: 'cook-ui-test',
  name: 'Fictional soup',
  recipeServings: 4,
  recipeIngredients: [
    { name: 'Reis', qty: 200, unit: 'g' },
    { name: 'Karotten', qty: 100, unit: 'g' },
    { name: 'Salz' }
  ],
  recipeSteps: ['Prepare vegetables', 'Cook rice', 'Serve']
};

const button = name => screen.getByRole('button', { name, exact: true });

describe('COOK-01: responsive cooking experience', () => {
  test('scales ingredients when servings change', () => {
    render(<CookingModeView meal={meal} onClose={() => {}}/>);

    fireEvent.click(button('Zutaten'));
    expect(screen.getByText('200 g')).toBeTruthy();

    fireEvent.click(button('Portion hinzufügen'));

    expect(screen.getByText('250 g')).toBeTruthy();
    expect(screen.getByText('125 g')).toBeTruthy();
    expect(screen.getByText('Salz')).toBeTruthy();
    expect(meal.recipeIngredients[0].qty).toBe(200);
  });

  test('preserves ingredient checks when switching panels', () => {
    render(<CookingModeView meal={meal} onClose={() => {}}/>);

    fireEvent.click(button('Zutaten'));
    fireEvent.click(screen.getByRole('checkbox', { name: /Reis/ }));

    fireEvent.click(button('Zubereitung'));
    fireEvent.click(button('Weiter'));
    fireEvent.click(button('Zutaten'));

    expect(screen.getByRole('checkbox', { name: /Reis/ }).checked).toBe(true);

    fireEvent.click(button('Zubereitung'));
    expect(screen.getByText('Schritt 2 von 3')).toBeTruthy();
  });

  test('allows direct navigation through the step overview', () => {
    render(<CookingModeView meal={meal} onClose={() => {}}/>);

    fireEvent.click(button('Übersicht'));
    fireEvent.click(button('Schritt 3: Serve'));

    expect(screen.getByText('Schritt 3 von 3')).toBeTruthy();
    expect(button('Weiter').disabled).toBe(true);
  });

  test('shows step position without requiring separate completion actions', () => {
    const { container } = render(<CookingModeView meal={meal} onClose={() => {}}/>);
    const past = () => container.querySelectorAll('.cooking-mode-segments [data-past="true"]');
    expect(screen.queryByRole('button', { name: /Schritt abschließen|Schritt als offen markieren/ })).toBeNull();
    expect(screen.queryByText(/abgeschlossen/)).toBeNull();
    expect(past()).toHaveLength(0);

    fireEvent.click(button('Weiter'));
    expect(screen.getByText('Schritt 2 von 3')).toBeTruthy();
    expect(past()).toHaveLength(1);
    fireEvent.click(button('Zurück'));
    expect(screen.getByText('Schritt 1 von 3')).toBeTruthy();
    expect(past()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /Schritt abschließen|Schritt als offen markieren/ })).toBeNull();
  });

  test('does not offer serving adjustments for an unknown recipe yield', () => {
    render(<CookingModeView meal={{ ...meal, recipeServings: undefined }}
      onClose={() => {}}/>);

    expect(screen.queryByRole('button', {
      name: 'Portion hinzufügen'
    })).toBeNull();

    expect(screen.queryByRole('button', {
      name: 'Portion reduzieren'
    })).toBeNull();
  });
});

 test('resets the instruction scroll without moving the card controls', () => {
    render(<CookingModeView meal={{ ...meal, recipeSteps: ['Long instruction '.repeat(100), 'Next instruction'] }} onClose={() => {}}/>);
    const body = screen.getByText(/^Long instruction/).closest('.cooking-mode-step-scroll');
    expect(body).not.toBeNull();
    expect(body.contains(button('Weiter'))).toBe(false);
    expect(body.contains(button('Übersicht'))).toBe(false);
    body.scrollTop = 120;
    fireEvent.click(button('Weiter'));
    expect(body.scrollTop).toBe(0);
    expect(body.textContent).toContain('Next instruction');
  });
