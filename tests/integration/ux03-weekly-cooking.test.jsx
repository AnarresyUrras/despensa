import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CookingView } from '../../src/features/meal-planning/CookingView.jsx';

const recipe = { id: 'm1', name: 'Test recipe', category: 'Eintopf', photoPath: 'fixture/photo.png', pdfPath: 'fixture/recipe.pdf', recipeUrl: 'https://example.invalid/recipe' };
const cook = { slot: 1, mealId: 'm1' };
const section = () => within(screen.getByRole('region', { name: 'Kochplan für die Woche' }));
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
    expect(slot(1).queryByText('Noch kein Rezept geplant.')).toBeNull();
    fireEvent.click(slot(2).getByRole('button', { name: 'Rezept wählen – Kochen 2' }));
    expect(setCookPicker).toHaveBeenCalledWith(2);
  });

  it('prioritizes an occupied second slot over an empty first slot without changing the slot identity', () => {
    renderCooking({ cookBySlot: { 2: { slot: 2, mealId: 'm1' } }, meals: [recipe], onStartCooking: vi.fn() });
    expect(section().getAllByRole('article')[0]).toBe(section().getByRole('article', { name: 'Kochen 2' }));
    expect(slot(2).getByRole('button', { name: 'Kochmodus starten' })).toBeTruthy();
    expect(slot(1).getByRole('button', { name: 'Rezept wählen – Kochen 1' })).toBeTruthy();
  });

  it('uses only supplied recipe media and retains existing recipe links and actions', () => {
    const { cookDone, setCookPicker, removeCook, editRecipeIngredients } = renderCooking({
      cookBySlot: { 1: cook }, meals: [recipe],
      fileUrls: { [recipe.photoPath]: 'https://example.invalid/photo.png', [recipe.pdfPath]: 'https://example.invalid/recipe.pdf' }
    });
    expect(screen.getByText(recipe.name)).toBeTruthy();
    expect(slot(1).queryByText('Kochen 1')).toBeNull();
    expect(slot(1).queryByText('Geplant')).toBeNull();
    expect(slot(1).queryByText('Ändern')).toBeNull();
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
    expect(slot(1).getByText('2 Zutaten fehlen')).toBeTruthy();
    const toggle = slot(1).getByRole('button', { name: 'Zutaten und Vorrat' });
    const details = document.getElementById(toggle.getAttribute('aria-controls'));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(details.hidden).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(details.hidden).toBe(false);
    expect(slot(1).getByText('Ausreichend')).toBeTruthy();
    expect(slot(1).getByText('Nicht ausreichend')).toBeTruthy();
    expect(slot(1).getByText('Fehlt')).toBeTruthy();
    expect(slot(1).getByText(/✗ Linsen ×1 \(Vorrat: 2\)/)).toBeTruthy();
    expect(document.querySelector('.dashboard-cook-photo img')).toBeNull();
  });

  it('expands each recipe independently and collapses it again', () => {
    const meal = { ...recipe, ingredients: [{ name: 'Reis', qty: 1 }] };
    renderCooking({ cookBySlot: { 1: cook, 2: { slot: 2, mealId: 'm1' } }, meals: [meal] });
    const first = slot(1).getByRole('button', { name: 'Zutaten und Vorrat' });
    const second = slot(2).getByRole('button', { name: 'Zutaten und Vorrat' });
    const panel = button => document.getElementById(button.getAttribute('aria-controls'));
    expect(panel(first).hidden).toBe(true);
    expect(panel(second).hidden).toBe(true);
    fireEvent.click(first);
    expect(panel(first).hidden).toBe(false);
    expect(panel(second).hidden).toBe(true);
    fireEvent.click(second);
    expect(panel(second).hidden).toBe(false);
    fireEvent.click(first);
    expect(panel(first).hidden).toBe(true);
    expect(panel(second).hidden).toBe(false);
  });

  it('offers the cooking mode before the collapsed ingredient details', () => {
    const onStartCooking = vi.fn();
    renderCooking({ cookBySlot: { 1: cook }, meals: [{ ...recipe, ingredients: [{ name: 'Reis', qty: 1 }] }], onStartCooking });
    const toggle = slot(1).getByRole('button', { name: 'Zutaten und Vorrat' });
    const details = document.getElementById(toggle.getAttribute('aria-controls'));
    const start = slot(1).getByRole('button', { name: 'Kochmodus starten' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(details.hidden).toBe(true);
    expect(start.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(start);
    expect(onStartCooking).toHaveBeenCalledWith('m1', 'cooking-slot-start-1', 1);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(details.hidden).toBe(true);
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
