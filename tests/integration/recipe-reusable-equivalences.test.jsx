import { useState } from 'react';
import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { StructuredRecipeEditor } from '../../src/features/recipes/StructuredRecipeEditor.jsx';
import { createRecipeDetailsDraft, serializeRecipeDetails } from '../../src/features/recipes/recipeDetails.js';
const stock = [{ id: 'new', name: 'Basmati', ean: '123', location: 'Schrank' }];
const meals = [{ recipeIngredients: [{ name: 'Reis', stockId: 'old', productEan: '123', reuseMapping: true }] }];
function Harness() {
  const [value, setValue] = useState(createRecipeDetailsDraft({ recipeIngredients: [{ name: 'Reis', qty: 100, unit: 'g' }] }));
  return <><StructuredRecipeEditor value={value} onChange={setValue} stock={stock} meals={meals}/><output aria-label="Saved draft">{JSON.stringify(serializeRecipeDetails(value))}</output></>;
}
describe('RECIPE-03 reuse in recipe editor', () => {
  test('shows a confirmed suggestion and saves reuse only after explicit selection', () => {
    render(<Harness/>);
    const control = screen.getByLabelText('Vorratsprodukt 1');
    expect(control.value).toBe('');
    expect(screen.getByText('Bekannte Zuordnung: Basmati')).toBeTruthy();
    fireEvent.change(control, { target: { value: 'new' } });
    fireEvent.click(screen.getByLabelText('Zuordnung wiederverwenden 1'));
    expect(JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0]).toMatchObject({ stockId: 'new', productEan: '123', reuseMapping: true });
    fireEvent.change(screen.getByLabelText('Rezeptzutat 1'), { target: { value: 'Mehl' } });
    expect(JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0]).toEqual({ name: 'Mehl', qty: 100, unit: 'g' });
  });
});
