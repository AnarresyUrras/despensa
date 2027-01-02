import { useState } from 'react';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { StructuredRecipeEditor } from '../../src/features/recipes/StructuredRecipeEditor.jsx';
import { RecipeLibraryForm } from '../../src/features/recipes/RecipeLibraryForm.jsx';
import { createRecipeDetailsDraft, serializeRecipeDetails } from '../../src/features/recipes/recipeDetails.js';

const stock=[
  {id:'z',productId:'pz',name:'Zimt gemahlen',location:'Gewürzschrank',packSize:40,packUnit:'g'},
  {id:'salt',productId:'ps',name:'Meersalz',location:'Schrank 2'},
  {id:'pepper',productId:'pp',name:'Pfeffer',location:'Gewürzschrank'},
  {id:'rice',productId:'pr',name:'Reis',location:'Schrank 10'},
  {id:'flour',productId:'pf',name:'Mehl',location:'Schrank 1'}
];
const meal={id:'recipe',name:'Fixture compact recipe',recipeServings:4,recipeIngredients:[
  {name:'Zimt',qty:'0.5',unit:'TL'},
  {name:'Salz',qty:'nach Geschmack',unit:'',stockId:'salt',productId:'ps'},
  {name:'Other',qty:200,unit:'g'},
  {name:'Pfeffer',qty:1,unit:'TL'}
],recipeSteps:['First step','Second step']};
const button=name=>screen.getByRole('button',{name,exact:true});
function Harness() {
  const [value,setValue]=useState(createRecipeDetailsDraft(meal));
  return <><StructuredRecipeEditor compactInitially storageVersion={2} value={value} onChange={setValue} stock={stock}/>
    <output aria-label="Saved draft">{JSON.stringify(serializeRecipeDetails(value))}</output></>;
}
const read=()=>JSON.parse(screen.getByLabelText('Saved draft').textContent);
test('existing recipes show compact summaries, pending filter, one-touch suggestion, and one searchable assignment at a time',()=>{
  render(<Harness/>);
  const scope=screen.getByRole('region',{name:'Zutaten zuordnen'});
  expect(scope.querySelectorAll('.structured-recipe-compact-row')).toHaveLength(4);
  expect(within(scope).queryAllByRole('combobox')).toHaveLength(0);
  expect(screen.queryByLabelText('Rezeptzutat 1')).toBeNull();
  expect(within(scope).getByText('3 von 4 Zutaten offen')).toBeTruthy();
  fireEvent.click(within(scope).getByRole('checkbox',{name:'Nur offene Zuordnungen'}));
  expect(scope.querySelectorAll('.structured-recipe-compact-row')).toHaveLength(3);
  const accept=within(scope).getByRole('checkbox',{name:'Vorschlag für Zutat 1 übernehmen: Zimt gemahlen'});
  expect(accept.checked).toBe(false);
  fireEvent.click(accept);
  expect(screen.getByLabelText('Vorratsprodukt 1').value).toBe('z');
  expect(screen.getByLabelText('Zuordnung wiederverwenden 1').checked).toBe(true);
  expect(read().recipeIngredients[0]).toMatchObject({name:'Zimt',stockId:'z',productId:'pz',reuseMapping:true,qty:0.5,unit:'TL'});
  expect(read().recipeIngredients[1]).toMatchObject({stockId:'salt',productId:'ps'});
  expect(read().recipeIngredients[1]).not.toHaveProperty('reuseMapping');
  fireEvent.click(button('Zuordnung für Zutat 3: Other'));
  expect(screen.queryByLabelText('Vorratsprodukt 1')).toBeNull();
  const search=screen.getByLabelText('Vorrat durchsuchen');
  const select=screen.getByLabelText('Vorratsprodukt 3');
  expect([...select.options].map(option=>option.value)).toEqual(['','salt','flour','pepper','rice','z']);
  fireEvent.change(search,{target:{value:'schrank 10'}});
  expect([...select.options].map(option=>option.value)).toEqual(['','rice']);
  fireEvent.click(within(screen.getByRole('group',{name:'Suchergebnisse'})).getByRole('button',{name:'Reis · Schrank 10',exact:true}));
  expect(read().recipeIngredients[2]).toMatchObject({name:'Other',stockId:'rice',productId:'pr',qty:200,reuseMapping:true});
  fireEvent.click(screen.getByLabelText('Zuordnung wiederverwenden 3'));
  expect(read().recipeIngredients[2]).not.toHaveProperty('reuseMapping');
  fireEvent.click(button('Zuordnung für Zutat 3: Other'));
  expect(scope.querySelectorAll('.structured-recipe-compact-row')).toHaveLength(1);
  fireEvent.click(button('Zubereitung bearbeiten'));
  expect(screen.queryByLabelText('Rezeptzutat 1')).toBeNull();
  fireEvent.click(within(scope).getByRole('checkbox',{name:'Nur offene Zuordnungen'}));
  fireEvent.click(button('Zuordnung für Zutat 3: Other'));
  expect(screen.getByLabelText('Menge der Rezeptzutat 3').value).toBe('200');
  expect(screen.getByLabelText('Schritt 1').value).toBe('First step');
  fireEvent.change(screen.getByLabelText('Rezeptzutat 3'),{target:{value:'Mehl'}});
  expect(read().recipeIngredients[2]).toMatchObject({name:'Mehl',stockId:'flour',productId:'pf',reuseMapping:true});
  fireEvent.click(button('Zubereitung einklappen'));
  fireEvent.click(button('Zuordnung für Zutat 3: Mehl'));
  expect(screen.queryByLabelText('Rezeptzutat 1')).toBeNull();
  expect(screen.getByText('Zugeordnet: Mehl')).toBeTruthy();
});
test('all library recipes use compact ingredients; new ingredients open individually',()=>{
  const save=vi.fn().mockResolvedValue(true);
  const {unmount}=render(<RecipeLibraryForm meal={meal} meals={[meal]} stock={stock} connected normalized structured onSave={save} onCancel={()=>{}}/>);
  expect(screen.getByRole('region',{name:'Zutaten zuordnen'})).toBeTruthy();
  expect(screen.queryByLabelText('Rezeptzutat 1')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox',{name:'Vorschlag für Zutat 1 übernehmen: Zimt gemahlen'}));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(button('Speichern'));
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][0].recipeDetails.recipeIngredients[0]).toMatchObject({stockId:'z',reuseMapping:true});
  unmount();
  render(<RecipeLibraryForm meals={[]} stock={stock} connected normalized structured onSave={save} onCancel={()=>{}}/>);
  expect(screen.getByRole('region',{name:'Zutaten zuordnen'})).toBeTruthy();
  fireEvent.click(button('Rezeptzutat hinzufügen'));
  expect(screen.getByLabelText('Rezeptzutat 1')).toBeTruthy();
});

test('cost exclusions can be changed from compact and detailed editors without altering ingredient links',()=>{
  render(<Harness/>);
  fireEvent.click(button('Zuordnung für Zutat 2: Salz'));
  const salt=screen.getByRole('checkbox',{name:'Preisberechnung: Zutat 2 ignorieren – Salz'});
  expect(salt.checked).toBe(true);
  fireEvent.click(salt);
  expect(read().recipeIngredients[1]).toMatchObject({name:'Salz',qty:'nach Geschmack',stockId:'salt',productId:'ps',ignoreCost:false});
  fireEvent.click(button('Zuordnung für Zutat 4: Pfeffer'));
  const pepper=screen.getByRole('checkbox',{name:'Preisberechnung: Zutat 4 ignorieren – Pfeffer'});
  expect(pepper.checked).toBe(false);
  fireEvent.click(pepper);
  expect(read().recipeIngredients[3]).toMatchObject({name:'Pfeffer',qty:1,unit:'TL',ignoreCost:true});
  fireEvent.click(button('Zubereitung bearbeiten'));
  expect(screen.getByRole('checkbox',{name:'Preisberechnung: Zutat 4 ignorieren – Pfeffer'}).checked).toBe(true);
  fireEvent.click(button('Zuordnung für Zutat 2: Salz'));
  expect(screen.getByRole('checkbox',{name:'Preisberechnung: Zutat 2 ignorieren – Salz'}).checked).toBe(false);
  expect(screen.queryByRole('checkbox',{name:'Preisberechnung: Zutat 4 ignorieren – Pfeffer'})).toBeNull();
});

test('opens the exact focused ingredient, allows correcting quantity and unit, and saves without scrolling to form bottom', async()=>{
  const save=vi.fn().mockResolvedValue(true);
  render(<RecipeLibraryForm meal={meal} meals={[meal]} stock={stock} connected normalized structured focusIngredientIndex={2} onSave={save} onCancel={()=>{}}/>);
  const qty=screen.getByLabelText('Menge der Rezeptzutat 3');
  expect(document.activeElement).toBe(qty);
  expect(screen.queryByLabelText('Menge der Rezeptzutat 1')).toBeNull();
  fireEvent.change(qty,{target:{value:'1'}});
  const unit=screen.getByLabelText('Einheit der Rezeptzutat 3');
  fireEvent.change(unit,{target:{value:'Stk'}});
  fireEvent.click(screen.getByRole('button',{name:'Rezept hier speichern'}));
  expect(save).toHaveBeenCalledOnce();
  const draft=save.mock.calls[0][0].recipeDetails;
  expect(draft.recipeIngredients[2]).toMatchObject({name:'Other',qty:'1',unit:'Stk'});
  expect(draft.recipeIngredients[1]).toMatchObject({name:'Salz',stockId:'salt',productId:'ps'});
  expect(draft.recipeSteps).toEqual(meal.recipeSteps);
});

test('editing a normal compact row also permits quantities and units',()=>{
  render(<Harness/>);
  fireEvent.click(button('Zuordnung für Zutat 3: Other'));
  fireEvent.change(screen.getByLabelText('Menge der Rezeptzutat 3'),{target:{value:'1'}});
  fireEvent.change(screen.getByLabelText('Einheit der Rezeptzutat 3'),{target:{value:'Stk'}});
  expect(read().recipeIngredients[2]).toMatchObject({name:'Other',qty:1,unit:'Stk'});
});

test('failed save displays actual reason, focuses the alert and keeps the visible recovery action enabled',async()=>{
  const save=vi.fn().mockResolvedValue(false),review=vi.fn();
  const {rerender}=render(<RecipeLibraryForm meal={meal} meals={[meal]} stock={stock} connected normalized structured focusIngredientIndex={2}
    onSave={save} onCancel={()=>{}} saveNotice="Rezept wurde auf einem anderen Gerät geändert." onReviewSync={review}/>);
  fireEvent.change(screen.getByLabelText('Menge der Rezeptzutat 3'),{target:{value:'1'}});
  fireEvent.click(screen.getByRole('button',{name:'Rezept hier speichern'}));
  const alert=await screen.findByRole('alert');
  expect(alert.textContent).toContain('Rezept wurde auf einem anderen Gerät geändert.');
  await waitFor(()=>expect(document.activeElement).toBe(alert));
  rerender(<RecipeLibraryForm meal={meal} meals={[meal]} stock={stock} connected normalized structured focusIngredientIndex={2} disabled
    onSave={save} onCancel={()=>{}} saveNotice="Rezept wurde auf einem anderen Gerät geändert." onReviewSync={review}/>);
  expect(screen.getByLabelText('Menge der Rezeptzutat 3').value).toBe('1');
  const action=screen.getByRole('button',{name:'Offenen Synchronisierungsvorgang prüfen'});
  expect(action.disabled).toBe(false);fireEvent.click(action);expect(review).toHaveBeenCalledOnce();
});
