import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CookingView } from '../../src/features/meal-planning/CookingView.jsx';

const recipe = { id: 'm1', name: 'Test recipe', category: 'Eintopf', photoPath: 'fixture/photo.png', pdfPath: 'fixture/recipe.pdf', recipeUrl: 'https://example.invalid/recipe' };
const cook = { slot: 1, mealId: 'm1' };
const section = () => within(screen.getByRole('region', { name: 'Kochen diese Woche' }));
const slot = n => within(section().getByRole('article', { name: `Kochen ${n}` }));

function renderCooking(overrides = {}, disabled = false) {
  const callbacks = { editRecipeIngredients: vi.fn(), cookDone: vi.fn(), setCookPicker: vi.fn(), removeCook: vi.fn() };
  render(<fieldset disabled={disabled}><CookingView cookBySlot={{}} meals={[]} fileUrls={{}}
    resolveIngredientStock={() => undefined} needs={{ byStock: new Map() }} {...callbacks} {...overrides}/></fieldset>);
  return callbacks;
}

describe('UX-03 weekly cooking presentation', () => {
  it('keeps both empty slots available and opens the correct selector', () => {
    const { setCookPicker } = renderCooking();
    expect(section().getAllByRole('article')).toHaveLength(2);
    expect(slot(1).getByText('Noch kein Rezept geplant.')).toBeTruthy();
    fireEvent.click(slot(2).getByRole('button', { name: 'Rezept wählen – Kochen 2' }));
    expect(setCookPicker).toHaveBeenCalledWith(2);
  });

  it('uses only supplied recipe media and retains existing recipe links and actions', () => {
    const { cookDone, setCookPicker, removeCook, editRecipeIngredients } = renderCooking({
      cookBySlot: { 1: cook }, meals: [recipe],
      fileUrls: { [recipe.photoPath]: 'https://example.invalid/photo.png', [recipe.pdfPath]: 'https://example.invalid/recipe.pdf' }
    });
    expect(screen.getByText(recipe.name)).toBeTruthy();
    expect(document.querySelector('.dashboard-cook-photo img').getAttribute('src')).toBe('https://example.invalid/photo.png');
    expect(slot(1).getByRole('link', { name: 'Rezept (PDF)' }).getAttribute('href')).toBe('https://example.invalid/recipe.pdf');
    expect(slot(1).getByRole('link', { name: 'Rezept-Link' }).getAttribute('href')).toBe(recipe.recipeUrl);
    fireEvent.click(slot(1).getByRole('button', { name: 'Gekocht' }));
    fireEvent.click(slot(1).getByRole('button', { name: 'Ändern – Kochen 1' }));
    fireEvent.click(slot(1).getByRole('button', { name: 'Entfernen – Kochen 1' }));
    fireEvent.click(slot(1).getByRole('button', { name: 'Zutaten ergänzen' }));
    expect(cookDone).toHaveBeenCalledWith(1);
    expect(setCookPicker).toHaveBeenCalledWith(1);
    expect(removeCook).toHaveBeenCalledWith(1);
    expect(editRecipeIngredients).toHaveBeenCalledWith('m1');
  });

  it('shows availability in text and uses the existing aggregate ingredient requirements', () => {
    const ingredients = [{ name: 'Reis', stockId: 's1', qty: 1 }, { name: 'Linsen', stockId: 's2', qty: 1 }, { name: 'Zwiebeln', qty: 2 }];
    renderCooking({ cookBySlot: { 1: cook }, meals: [{ ...recipe, ingredients }],
      resolveIngredientStock: ing => ing.stockId ? { id: ing.stockId, closed: 1, opened: 1 } : undefined,
      needs: { byStock: new Map([['s1', { need: 2 }], ['s2', { need: 3 }]]) } });
    expect(slot(1).getByText('Ausreichend')).toBeTruthy();
    expect(slot(1).getByText('Nicht ausreichend')).toBeTruthy();
    expect(slot(1).getByText('Fehlt')).toBeTruthy();
    expect(slot(1).getByText(/✗ Linsen ×1 \(Vorrat: 2\)/)).toBeTruthy();
    expect(document.querySelector('.dashboard-cook-photo img')).toBeNull();
  });

  it('allows the existing selector to recover an unavailable recipe without pretending it exists', () => {
    const { setCookPicker } = renderCooking({ cookBySlot: { 1: cook } });
    expect(slot(1).getByText('Das geplante Rezept ist nicht verfügbar.')).toBeTruthy();
    expect(slot(1).queryByRole('button', { name: 'Gekocht' })).toBeNull();
    fireEvent.click(slot(1).getByRole('button', { name: 'Rezept wählen – Kochen 1' }));
    expect(setCookPicker).toHaveBeenCalledWith(1);
  });

  it('preserves the editing fieldset guard for all cooking buttons', () => {
    renderCooking({ cookBySlot: { 1: cook }, meals: [recipe] }, true);
    for (const button of section().getAllByRole('button')) expect(button.matches(':disabled')).toBe(true);
  });
});
