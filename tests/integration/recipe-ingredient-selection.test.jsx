import { useState } from 'react';
import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { StructuredRecipeEditor } from '../../src/features/recipes/StructuredRecipeEditor.jsx';
import { createRecipeDetailsDraft, serializeRecipeDetails } from '../../src/features/recipes/recipeDetails.js';

const stock = [{ id: 'rice', name: 'Basmati Reis', location: 'Schrank', packSize: 500, packUnit: 'g', closed: 2, opened: 0 }];
function Harness() {
  const [value, setValue] = useState(createRecipeDetailsDraft({ recipeIngredients: [{ name: 'Reis', qty: 100, unit: 'g' }] }));
  return <><StructuredRecipeEditor value={value} onChange={setValue} stock={stock}/><output aria-label="Saved draft">{JSON.stringify(serializeRecipeDetails(value))}</output></>;
}

describe('RECIPE-03 ingredient selection editor', () => {
  test('suggests a product without selecting it; explicit selection is saved', () => {
    render(<Harness/>);
    const control = screen.getByLabelText('Vorratsprodukt 1');
    expect(control.value).toBe('');
    expect(screen.getByText('Vorschlag: Basmati Reis')).toBeTruthy();
    fireEvent.change(control, { target: { value: 'rice' } });
    expect(JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0].stockId).toBe('rice');
    fireEvent.change(screen.getByLabelText('Rezeptzutat 1'), { target: { value: 'Mehl' } });
    expect(control.value).toBe('');
    expect(JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0]).not.toHaveProperty('stockId');
  });
});
