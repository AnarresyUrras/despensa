import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createI18n, createLocaleFormatters } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';
import { CookingModeView } from '../../src/features/cooking-mode/CookingModeView.jsx';
import { RecipePdfReview } from '../../src/features/recipes/import/RecipePdfReview.jsx';
import { StructuredRecipeEditor } from '../../src/features/recipes/StructuredRecipeEditor.jsx';

const fr = { recipes: {
  'cook.heading': 'Mode cuisine',
  'cook.moreServings': 'Ajouter une portion',
  'cook.stepCount': 'Étape {index} sur {total}',
  'editor.heading': 'Recette',
  'editor.step': 'Étape {index}',
  'pdf.heading': 'Analyse du PDF',
  'pdf.accept': 'Importer la recette'
} };
const locale = {
  t: createI18n({ de, fr }, { strict: true }).forLocale('fr-FR').t,
  formats: createLocaleFormatters('fr-FR')
};
const meal = Object.freeze({
  id: 'm1', name: 'User recipe {name}', recipeServings: 4, portions: 0,
  recipeIngredients: [{ name: 'User ingredient', qty: 1000, unit: 'g' }],
  recipeSteps: ['User instruction {index}', 'Second instruction']
});

test('cooking uses localized controls and step counts without changing recipe content or callback portions', () => {
  const close = vi.fn();
  render(<CookingModeView {...locale} meal={meal} onClose={close}/>);
  const view = within(screen.getByRole('main', { name: 'Mode cuisine' }));
  expect(view.getByRole('heading', { name: meal.name })).toBeTruthy();
  expect(view.getByText('Étape 1 sur 2')).toBeTruthy();
  expect(view.getByText(meal.recipeSteps[0])).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'Ajouter une portion' }));
  fireEvent.click(view.getByRole('button', { name: 'Weiter' }));
  expect(view.getByText(meal.recipeSteps[1])).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'Kochmodus verlassen' }));
  expect(close).toHaveBeenCalledExactlyOnceWith(5);
  expect(meal.recipeServings).toBe(4);
});

test('recipe editor changes instructions without translating saved ingredients or original values', () => {
  const change = vi.fn();
  render(<StructuredRecipeEditor {...locale} value={meal} onChange={change}/>);
  expect(screen.getByRole('region', { name: 'Recette' })).toBeTruthy();
  expect(screen.getByLabelText('Étape 1').value).toBe(meal.recipeSteps[0]);
  fireEvent.change(screen.getByLabelText('Étape 1'), { target: { value: 'New {name}' } });
  expect(change).toHaveBeenCalledExactlyOnceWith({
    ...meal, recipeSteps: ['New {name}', meal.recipeSteps[1]]
  });
});

test('PDF review gives localized controls while leaving the imported source text intact', () => {
  const onAccept = vi.fn();
  const result = {
    titleCandidate: meal.name, draft: meal, warnings: [],
    sourceText: 'Original PDF {count}\n1000 g'
  };
  render(<RecipePdfReview {...locale} state={{ status: 'review', result }} onAccept={onAccept}/>);
  const review = within(screen.getByRole('region', { name: 'Analyse du PDF' }));
  expect(review.getByText('Rezeptdaten erkannt')).toBeTruthy();
  expect(document.querySelector('pre').textContent).toBe(result.sourceText);
  fireEvent.click(review.getByRole('button', { name: 'Importer la recette' }));
  expect(onAccept).toHaveBeenCalledOnce();
});
