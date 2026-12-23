import { useState } from 'react';
import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { StructuredRecipeEditor } from '../../src/features/recipes/StructuredRecipeEditor.jsx';
import { createRecipeDetailsDraft, serializeRecipeDetails } from '../../src/features/recipes/recipeDetails.js';

const stock = [{ id: 'rice', name: 'Basmati Reis', location: 'Schrank', packSize: 500, packUnit: 'g', closed: 2, opened: 0 }];
function Harness({ products = stock }) {
  const [value, setValue] = useState(createRecipeDetailsDraft({ recipeIngredients: [{ name: 'Reis', qty: 100, unit: 'g' }] }));
  return <><StructuredRecipeEditor value={value} onChange={setValue} stock={products}/><output aria-label="Saved draft">{JSON.stringify(serializeRecipeDetails(value))}</output></>;
}

describe('RECIPE-03 ingredient selection editor', () => {
  test('suggests a product without selecting it; explicit selection is saved', () => {
    render(<Harness/>);
    const control = screen.getByLabelText('Vorratsprodukt 1');
    expect(control.value).toBe('');
    expect(screen.getByText('Vorschlag: Basmati Reis')).toBeTruthy();
    const accept = screen.getByRole('checkbox', { name: 'Vorschlag für Zutat 1 übernehmen: Basmati Reis' });
    expect(accept.checked).toBe(false);
    fireEvent.click(accept);
    expect(control.value).toBe('rice');
    expect(screen.getByLabelText('Zuordnung wiederverwenden 1').checked).toBe(true);
    expect(screen.queryByRole('checkbox', { name: /Vorschlag für Zutat/ })).toBeNull();
    expect(JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0].stockId).toBe('rice');
    fireEvent.change(screen.getByLabelText('Rezeptzutat 1'), { target: { value: 'Mehl' } });
    expect(control.value).toBe('');
    expect(JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0]).not.toHaveProperty('stockId');
  });
});

test('sorts the actual recipe selector by natural display name, with stable duplicate placement ordering and unchanged identities', () => {
  const products = [
    { ...stock[0], id: 'z', name: 'Zucchini' },
    { ...stock[0], id: 'r10', name: 'Reis 10' },
    { ...stock[0], id: 'r2', name: 'Reis 2' },
    { ...stock[0], id: 'b', name: 'Äpfel', location: 'Schrank 2' },
    { ...stock[0], id: 'a', name: 'äpfel', location: 'Schrank 1' },
    { ...stock[0], id: 'same-name', name: 'äpfel', location: 'Schrank 1' }
  ];
  const before = structuredClone(products);
  render(<Harness products={products}/>);
  const control = screen.getByLabelText('Vorratsprodukt 1');
  expect([...control.options].map(option => option.value)).toEqual(['', 'a', 'same-name', 'b', 'r2', 'r10', 'z']);
  expect(products).toEqual(before);
  expect(control.value).toBe('');
  fireEvent.change(control, { target: { value: 'r10' } });
  expect(JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0]).toMatchObject({stockId:'r10', qty:100, unit:'g'});
});

test('matches newly typed full names and offers explicit completion for existing unassigned recipe rows', () => {
  const products = [...stock, { id: 'flour', name: 'Mehl', location: 'Schrank' }];
  render(<Harness products={products}/>);
  const saved = () => JSON.parse(screen.getByLabelText('Saved draft').textContent).recipeIngredients[0];
  const control = screen.getByLabelText('Vorratsprodukt 1');
  expect(control.value).toBe('');
  fireEvent.change(screen.getByLabelText('Rezeptzutat 1'), { target: { value: 'Mehl' } });
  expect(control.value).toBe('flour');
  expect(saved()).toMatchObject({stockId:'flour',reuseMapping:true});
  fireEvent.change(control,{target:{value:''}});
  expect(control.value).toBe('');
  expect(saved()).not.toHaveProperty('stockId');
  fireEvent.click(screen.getByRole('button',{name:'Eindeutige Zuordnungen ergänzen'}));
  expect(control.value).toBe('flour');
  expect(saved()).toMatchObject({stockId:'flour',reuseMapping:true});
});

test('does not offer one-click acceptance for ambiguous or absent suggestions', () => {
  render(<Harness products={[...stock, { ...stock[0], id:'other', name:'Jasmin Reis' }]}/>);
  const control = screen.getByLabelText('Vorratsprodukt 1');
  expect(control.value).toBe('');
  expect(screen.queryByRole('checkbox', { name: /Vorschlag für Zutat/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('Rezeptzutat 1'), {target:{value:'Salz'}});
  expect(control.value).toBe('');
  expect(screen.queryByRole('checkbox', { name: /Vorschlag für Zutat/ })).toBeNull();
});
