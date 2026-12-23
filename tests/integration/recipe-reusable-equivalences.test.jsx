import { useState } from 'react';
import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { StructuredRecipeEditor } from '../../src/features/recipes/StructuredRecipeEditor.jsx';
import { createRecipeDetailsDraft, serializeRecipeDetails } from '../../src/features/recipes/recipeDetails.js';
const stock = [{ id: 'new', name: 'Basmati', ean: '123', location: 'Schrank' }];
const meals = [{ recipeIngredients: [{ name: 'Reis', stockId: 'old', productEan: '123', reuseMapping: true }] }];
function Harness({ existing = { name: 'Reis', qty: 100, unit: 'g' } } = {}) {
  const [value, setValue] = useState(createRecipeDetailsDraft({ recipeIngredients: [existing] }));
  return <><StructuredRecipeEditor value={value} onChange={setValue} stock={stock} meals={meals}/><output aria-label="Saved draft">{JSON.stringify(serializeRecipeDetails(value))}</output></>;
}
describe('RECIPE-03 reuse in recipe editor', () => {
  test('shows a confirmed suggestion and enables reuse by default only after explicit selection', () => {
    render(<Harness/>);
    const control = screen.getByLabelText('Vorratsprodukt 1');
    expect(control.value).toBe('');
    expect(screen.queryByLabelText('Zuordnung wiederverwenden 1')).toBeNull();
    expect(screen.getByText('Bekannte Zuordnung: Basmati')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vorschlag für Zutat 1 übernehmen: Basmati' }));
    expect(screen.getByLabelText('Zuordnung wiederverwenden 1').checked).toBe(true);
    expect(JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0]).toMatchObject({ stockId: 'new', productEan: '123', reuseMapping: true });
    fireEvent.change(screen.getByLabelText('Rezeptzutat 1'), { target: { value: 'Mehl' } });
    expect(JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0]).toEqual({ name: 'Mehl', qty: 100, unit: 'g' });
  });
  test('an existing one-off mapping remains unchecked, and a new assignment can still be one-off', () => {
    render(<Harness existing={{ name: 'Reis', qty: 100, unit: 'g', stockId: 'new', productEan: '123' }}/>);
    const control = screen.getByLabelText('Vorratsprodukt 1');
    const saved = () => JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0];
    expect(screen.getByLabelText('Zuordnung wiederverwenden 1').checked).toBe(false);
    expect(saved()).not.toHaveProperty('reuseMapping');
    fireEvent.change(control, { target: { value: '' } });
    expect(saved()).not.toHaveProperty('stockId');
    expect(screen.queryByLabelText('Zuordnung wiederverwenden 1')).toBeNull();
    fireEvent.change(control, { target: { value: 'new' } });
    expect(screen.getByLabelText('Zuordnung wiederverwenden 1').checked).toBe(true);
    fireEvent.click(screen.getByLabelText('Zuordnung wiederverwenden 1'));
    expect(screen.getByLabelText('Zuordnung wiederverwenden 1').checked).toBe(false);
    expect(saved()).toMatchObject({ stockId: 'new', productEan: '123' });
    expect(saved()).not.toHaveProperty('reuseMapping');
  });
});
