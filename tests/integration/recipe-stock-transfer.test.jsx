import { useState } from 'react';
import { expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { StructuredRecipeEditor } from '../../src/features/recipes/StructuredRecipeEditor.jsx';
import { createRecipeDetailsDraft } from '../../src/features/recipes/recipeDetails.js';

function Harness() {
  const [value, setValue] = useState(createRecipeDetailsDraft({ recipeIngredients: [{ name: 'Rice', stockId: 'rice', qty: 500, unit: 'g' }] }));
  const [items, setItems] = useState([{ stockId: 'rice', name: 'Rice', qty: 2 }]);
  return <><StructuredRecipeEditor value={value} onChange={setValue} stock={[{ id: 'rice', name: 'Rice', packSize: 500, packUnit: 'g' }]} stockIngredients={items} onStockIngredientsChange={setItems}/><output aria-label="Stock draft">{JSON.stringify(items)}</output></>;
}
test('structured recipe editing no longer offers a fixed package transfer', () => {
  render(<Harness/>);
  expect(screen.queryByRole('button', { name: /Vorratszutaten (übernehmen|ersetzen)/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('Menge der Rezeptzutat 1'), { target: { value: '1000' } });
  expect(screen.getByLabelText('Menge der Rezeptzutat 1').value).toBe('1000');
  expect(JSON.parse(screen.getByLabelText('Stock draft').textContent)).toEqual([{ stockId: 'rice', name: 'Rice', qty: 2 }]);
});
