import { cookingCompletion, fillCookingCompletion } from '../cookingCompletion.jsx';
import { describe, expect, test, vi } from 'vitest';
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

  test('keeps planned portions when switching panels and reopening Cooking Mode', () => {
    const structured = { ...meal, recipeServings: 4, recipeSteps: ['Cook rice'],
      recipeIngredients: [{ name: 'Reis', qty: 1000, unit: 'g' }] };
    renderApp({ freezerMeals: [structured],
      cooks: [{ id: 'cook:1', slot: 1, mealId: meal.id, instanceId: 'fictional' }] }, 'Übersicht');
    const before = state();
    const openMode = () => fireEvent.click(within(screen.getByRole('article', { name: 'Kochen 1' }))
      .getByRole('button', { name: 'Kochmodus starten' }));

    openMode();
    fireEvent.click(button('Zutaten'));
    fireEvent.click(button('Portion reduzieren'));
    fireEvent.click(button('Portion reduzieren'));
    expect(screen.getByLabelText('Portionen').textContent).toBe('2');
    expect(screen.getByText('500 g')).toBeTruthy();

    fireEvent.click(button('Zubereitung'));
    fireEvent.click(button('Zutaten'));
    expect(screen.getByLabelText('Portionen').textContent).toBe('2');
    expect(screen.getByText('500 g')).toBeTruthy();

    fireEvent.click(button('Kochmodus verlassen'));
    expect(state()).toEqual(before);
    openMode();
    fireEvent.click(button('Zutaten'));
    expect(screen.getByLabelText('Portionen').textContent).toBe('2');
    expect(screen.getByText('500 g')).toBeTruthy();
    expect(state()).toEqual(before);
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
    const prompts = answerPrompts();
    fireEvent.click(button('Gekocht'));
    expect(cookingCompletion().getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ }).value).toBe('2');
    fillCookingCompletion(1, 0, 2);
    expect(prompts).not.toHaveBeenCalled();
    expect(state().stock[0].closed).toBe(2);
    expect(state().freezerMeals[0]).toMatchObject({ portions: 1, recipeServings: 4, recipeIngredients: structured.recipeIngredients });
    expect(state().cooks).toEqual([]);
  });

  test('cancels the cooking session only after confirmation and resets planned portions without writes', () => {
    const structured = { ...meal, recipeServings: 4, recipeSteps: ['Cook rice'],
      recipeIngredients: [{ name: 'Reis', qty: 1000, unit: 'g' }] };
    renderApp({ freezerMeals: [structured],
      cooks: [{ id: 'cook:1', slot: 1, mealId: meal.id, instanceId: 'fictional' }] }, 'Übersicht');
    const before = state();
    const openMode = () => fireEvent.click(within(screen.getByRole('article', { name: 'Kochen 1' }))
      .getByRole('button', { name: 'Kochmodus starten' }));

    openMode();
    fireEvent.click(button('Zutaten'));
    fireEvent.click(button('Portion reduzieren'));
    fireEvent.click(button('Kochmodus verlassen'));
    openMode();
    fireEvent.click(button('Zutaten'));
    fireEvent.click(button('Portion reduzieren'));

    const confirmation = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      fireEvent.click(button('Kochen abbrechen'));
      expect(screen.getByLabelText('Portionen').textContent).toBe('2');
      expect(state()).toEqual(before);
      fireEvent.click(button('Kochen abbrechen'));
      expect(confirmation).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('main', { name: 'Kochmodus' })).toBeNull();
      expect(state()).toEqual(before);
      openMode();
      fireEvent.click(button('Zutaten'));
      expect(screen.getByLabelText('Portionen').textContent).toBe('4');
      expect(screen.getByText('1000 g')).toBeTruthy();
      expect(state()).toEqual(before);
    } finally {
      confirmation.mockRestore();
    }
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

test('BUG-149: finishes the last step without requiring ingredients in stock or reopening the shopping list', () => {
  const structured = { ...meal, recipeServings: 4, recipeSteps: ['First step', 'Last step'],
    recipeIngredients: [{ name: 'Unrecorded ingredient', qty: 1000, unit: 'g' }] };
  const layouts = [{ id: 'freezer-layout:a', name: 'Test freezer', initialFreezing: true, levels: 1, rows: 1, columns: 1,
    compartments: [{ id: 'freezer-box:a', name: 'Box 1', level: 0, row: 0, column: 0 }] }];
  renderApp({ freezerMeals: [structured], stock: [], shopping: [], freezerLayouts: layouts,
    cooks: [{ id: 'cook:1', slot: 1, mealId: meal.id, instanceId: 'fictional' }] }, 'Übersicht');
  const before = state();
  fireEvent.click(within(screen.getByRole('article', { name: 'Kochen 1' })).getByRole('button', { name: 'Kochmodus starten' }));
  fireEvent.click(button('Zutaten'));
  fireEvent.click(button('Portion reduzieren'));
  fireEvent.click(button('Portion reduzieren'));
  fireEvent.click(button('Zubereitung'));
  expect(within(mode()).queryByRole('button', { name: 'Gekocht' })).toBeNull();
  fireEvent.click(button('Weiter'));
  expect(within(mode()).queryByRole('button', { name: 'Weiter' })).toBeNull();

  const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    const prompts = answerPrompts();
    const openCompletion = () => {
      fireEvent.click(within(mode()).getByRole('button', { name: 'Gekocht' }));
      return within(screen.getByRole('dialog', { name: 'Kochvorgang abschließen' }));
    };
    let completion = openCompletion();
    const total = completion.getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ });
    expect(total.value).toBe('2');
    fireEvent.change(total, { target: { value: '0' } });
    expect(completion.getByRole('button', { name: 'Weiter' }).disabled).toBe(true);
    fireEvent.click(completion.getByRole('button', { name: 'Abbrechen' }));
    expect(state()).toEqual(before);
    expect(within(mode()).getByText('Schritt 2 von 2')).toBeTruthy();

    completion = openCompletion();
    expect(completion.getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ }).value).toBe('2');
    expect(completion.getByRole('spinbutton', { name: 'M-Portionen (normal)' }).value).toBe('2');
    fireEvent.click(completion.getByRole('button', { name: 'Weiter' }));
    let destination = within(screen.getByRole('dialog', { name: 'Gefrierschrank auswählen' }));
    expect(state()).toEqual(before);
    fireEvent.click(destination.getByRole('button', { name: 'Abbrechen' }));
    expect(within(mode()).getByText('Schritt 2 von 2')).toBeTruthy();
    expect(state()).toEqual(before);

    completion = openCompletion();
    fireEvent.change(completion.getByRole('spinbutton', { name: 'M-Portionen (normal)' }), { target: { value: '1' } });
    fireEvent.change(completion.getByRole('spinbutton', { name: 'S-Portionen (klein)' }), { target: { value: '1' } });
    fireEvent.click(completion.getByRole('button', { name: 'Weiter' }));
    destination = within(screen.getByRole('dialog', { name: 'Gefrierschrank auswählen' }));
    fireEvent.click(destination.getByRole('button', { name: 'Fach auswählen: Box 1' }));
    fireEvent.click(destination.getByRole('button', { name: 'Einfrieren bestätigen' }));
    expect(screen.queryByRole('main', { name: 'Kochmodus' })).toBeNull();
    expect(state().cooks).toEqual([]);
    expect(state().stock).toEqual([]);
    expect(state().shopping).toEqual([]);
    expect(state().freezerMeals[0]).toMatchObject({ portions: 2, small: 1, location: 'Test freezer', box: 'freezer-box:a' });
    expect(confirmation).not.toHaveBeenCalled();
    expect(prompts).not.toHaveBeenCalled();
    expect(screen.getByText(/Gekocht gespeichert/)).toBeTruthy();
  } finally {
    confirmation.mockRestore();
  }
});

test('BUG-149: completes an empty recipe directly from the freezer cooking view', () => {
  const structured = { ...meal, recipeServings: 4, recipeSteps: ['Cook rice'],
    recipeIngredients: [{ name: 'Rice not recorded', qty: 1000, unit: 'g' }] };
  renderApp({ freezerMeals: [structured], stock: [], shopping: [] }, 'Gefrierschrank');
  fireEvent.click(screen.getByRole('button', { name: 'Details: Fictional soup' }));
  fireEvent.click(within(mealCard(meal.name)).getByRole('button', { name: 'Kochmodus starten' }));
  const prompts = answerPrompts();
  fireEvent.click(within(mode()).getByRole('button', { name: 'Gekocht' }));
  const completion = within(screen.getByRole('dialog', { name: 'Kochvorgang abschließen' }));
  fireEvent.change(completion.getByRole('spinbutton', { name: 'M-Portionen (normal)' }), { target: { value: '2' } });
  fireEvent.click(completion.getByRole('button', { name: 'Weiter' }));
  expect(prompts).not.toHaveBeenCalled();
  expect(screen.queryByRole('main', { name: 'Kochmodus' })).toBeNull();
  expect(state().freezerMeals[0]).toMatchObject({ portions: 2, small: 0 });
  expect(state().stock).toEqual([]);
  expect(state().shopping).toEqual([]);
});

test('BUG-149: saves a cooked recipe without freezing portions from the in-app dialog', () => {
  const structured = { ...meal, recipeServings: 4, recipeSteps: ['Cook rice'],
    recipeIngredients: [{ name: 'Reis', qty: 1000, unit: 'g' }] };
  renderApp({ freezerMeals: [structured],
    stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 3, opened: 0, packSize: 500, packUnit: 'g', unit: 'Packungen' }],
    cooks: [{ id: 'cook:1', slot: 1, mealId: meal.id, instanceId: 'fictional' }] }, 'Übersicht');
  fireEvent.click(within(screen.getByRole('article', { name: 'Kochen 1' })).getByRole('button', { name: 'Kochmodus starten' }));
  const prompts = answerPrompts();
  fireEvent.click(within(mode()).getByRole('button', { name: 'Gekocht' }));
  const completion = within(screen.getByRole('dialog', { name: 'Kochvorgang abschließen' }));
  fireEvent.change(completion.getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ }), { target: { value: '2' } });
  fireEvent.change(completion.getByRole('spinbutton', { name: 'M-Portionen (normal)' }), { target: { value: '0' } });
  fireEvent.click(completion.getByRole('button', { name: 'Gekocht speichern' }));
  expect(prompts).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog', { name: 'Gefrierschrank auswählen' })).toBeNull();
  expect(screen.queryByRole('main', { name: 'Kochmodus' })).toBeNull();
  expect(state().cooks).toEqual([]);
  expect(state().stock[0].closed).toBe(2);
  expect(state().freezerMeals[0].portions).toBe(0);
});
