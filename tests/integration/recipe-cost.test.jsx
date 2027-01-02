import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { expect,test,vi } from 'vitest';
import { useState } from 'react';
import { planRecipeStockAssignment } from '../../src/features/recipes/recipeStockAssignment.js';
import { planRecipeCostExclusion } from '../../src/features/recipes/recipeCostExclusions.js';
import { RecipeCost } from '../../src/features/recipes/RecipeCost.jsx';
import { MealPlanView } from '../../src/features/meal-planning/MealPlanView.jsx';
import { TodayMeal } from '../../src/features/dashboard/TodayMeal.jsx';
import { createRecipeCostContext } from '../../src/features/recipes/recipeCost.js';
import { i18n,createLocaleFormatters } from '../../src/i18n/index.js';
const date='2026-12-29';
const meal={id:'meal',name:'Fixture rice',recipeServings:4,recipeIngredients:[{name:'Rice',productId:'rice',qty:500,unit:'g'}]};
const data={storageVersion:2,householdId:'home',products:[{id:'rice'}],stock:[],purchases:[{
  id:'purchase',date,currency:'EUR',totalCents:400,lines:[{id:'line',productId:'rice',packUnit:'g',packSize:500,packageCount:1,amountCents:400}]
}]};
const context=createRecipeCostContext(data,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date});
const locale=lang=>({t:i18n.forLocale(lang).t,formats:createLocaleFormatters(lang)});

test('renders complete estimated serving and batch amount and updates without misleading partial costs',()=>{
  const {rerender,container}=render(<RecipeCost meal={meal} context={context} servings={8} showBatch {...locale('de')}/>);
  expect(screen.getByText(/Geschätzt 1,00\s*€ pro Portion/u)).toBeTruthy();
  expect(screen.getByText(/Geschätzt 8,00\s*€ für 8/u)).toBeTruthy();
  rerender(<RecipeCost meal={{...meal,recipeIngredients:[...meal.recipeIngredients,{name:'Salt',qty:1,unit:'g'}]}} context={context} showBatch {...locale('es')}/>);
  expect(container.querySelector('.recipe-cost')).toBeNull();
  expect(screen.queryByText(/Salt/u)).toBeNull();
  expect(screen.queryByText(/por porción/u)).toBeNull();
  rerender(<RecipeCost meal={meal} context={null} {...locale('es')}/>);
  expect(container.querySelector('.recipe-cost')).toBeNull();
});
test('planner displays planned rather than default serving count while leaving controls intact',()=>{
  render(<MealPlanView days={[date]} todayDate={date} planByDate={{[date]:{mealId:meal.id,portions:2}}} meals={[meal]} fileUrls={{}}
    recipeCostContext={context} fillPlan={vi.fn()} setPickerDay={vi.fn()} removePlan={vi.fn()} {...locale('de')}/>);
  expect(screen.getByText(/Geschätzt 1,00\s*€ pro Portion/u)).toBeTruthy();
  expect(screen.getByText(/Geschätzt 2,00\s*€ für 2/u)).toBeTruthy();
});

const unavailableMeals=[
  {label:'missing price',meal:{...meal,recipeIngredients:[...meal.recipeIngredients,{name:'Salt',qty:1,unit:'g'}]},context},
  {label:'invalid recipe servings',meal:{...meal,recipeServings:null},context},
  {label:'missing ingredients',meal:{...meal,recipeIngredients:[]},context},
  {label:'unconfirmed synchronization',meal,context:null},
];
test.each(unavailableMeals)('planner and today card omit the entire price for $label',({meal:unavailable,context:costContext})=>{
  const entry={mealId:unavailable.id,portions:2};
  const change=vi.fn(),remove=vi.fn();
  const {container}=render(<><MealPlanView days={[date]} todayDate={date} planByDate={{[date]:entry}} meals={[unavailable]} fileUrls={{}}
    recipeCostContext={costContext} fillPlan={vi.fn()} setPickerDay={change} removePlan={remove} {...locale('es')}/>
    <TodayMeal date={date} entry={entry} meals={[unavailable]} fileUrls={{}} recipeCostContext={costContext} onPlan={change} {...locale('es')}/></>);
  expect(container.querySelector('.recipe-cost')).toBeNull();
  expect(screen.getAllByText(unavailable.name)).toHaveLength(2);
  expect(screen.getByText('2 raciones')).toBeTruthy();
  expect(screen.getByText('Raciones planificadas: 2')).toBeTruthy();
  expect(screen.getAllByRole('button').length).toBeGreaterThanOrEqual(3);
});

test('communicates the exclusion only with a valid estimate and omits all-excluded cost',()=>{
  const ignored={name:'Salt',qty:'to taste',unit:''};
  const {container,rerender}=render(<RecipeCost meal={{...meal,recipeIngredients:[...meal.recipeIngredients,ignored]}} context={context} {...locale('es')}/>);
  expect(container.querySelector('.recipe-cost')).not.toBeNull();
  expect(screen.getByText('Ingredientes excluidos: 1')).toBeTruthy();
  rerender(<RecipeCost meal={{...meal,recipeIngredients:[ignored]}} context={context} {...locale('es')}/>);
  expect(container.querySelector('.recipe-cost')).toBeNull();
});


test('recipe detail offers a collapsed calculation action, revealing only missing ingredients and reasons',()=>{
  const incomplete={...meal,recipeIngredients:[...meal.recipeIngredients,{name:'Butter',qty:1,unit:'EL',productId:'rice'},{name:'Onion',qty:1,unit:'Stk'},{name:'Salz',qty:'nach Geschmack'}]};
  const {container}=render(<RecipeCost meal={incomplete} context={context} diagnostics {...locale('es')}/>);
  const details=container.querySelector('details');
  expect(details.open).toBe(false);
  expect(screen.getByText('Calcular precio por ración')).toBeTruthy();
  expect(container.querySelector('.recipe-cost')).toBeNull();
  expect(details.textContent).toContain('Butter');expect(details.textContent).toContain('Falta una cantidad o unidad compatible');
  expect(details.textContent).toContain('Onion');expect(details.textContent).toContain('Asocia un producto de la despensa');
  expect(details.textContent).not.toContain('Rice');expect(details.textContent).not.toContain('Salz');
});


test('recipe detail displays a known serving price immediately, without a calculation button',()=>{
  const {container}=render(<RecipeCost meal={meal} context={context} diagnostics {...locale('es')}/>);
  expect(container.querySelector('.recipe-cost')).not.toBeNull();
  expect(screen.queryByText('Calcular precio por ración')).toBeNull();
});

test('shows a live recipe estimate with the average-item-weight disclosure',()=>{
  const produce={...data,products:[{id:'rice',packUnit:'g',packSize:750,averageItemGrams:100}],purchases:[]};
  const weightedContext=createRecipeCostContext(produce,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,
    pricing:new Map([['rice',{usualCents:179,targetCents:0,observations:[]}]])});
  const byItem={...meal,recipeIngredients:[{name:'Zwiebel',qty:1,unit:'',productId:'rice'}]};
  render(<RecipeCost meal={byItem} context={weightedContext} diagnostics {...locale('es')}/>);
  expect(screen.getByText('Incluye pesos medios por unidad')).toBeTruthy();
  expect(screen.getByText(/Estimación: 0,06\s*€ por porción/u)).toBeTruthy();
  expect(screen.queryByText('Calcular precio por ración')).toBeNull();
});

test('direct cost assignment uses the original ingredient index, defaults to recurring, and recalculates without leaving detail',async()=>{
  const unlinked={...meal,recipeIngredients:[{name:'Salz',qty:'nach Geschmack',unit:''},{name:'Rice',qty:500,unit:'g'}]};
  const stock=[{id:'rice-stock',productId:'rice',name:'Rice',closed:0,opened:0,packSize:500,packUnit:'g',location:'Pantry'}];
  const source={...data,products:[{id:'rice',name:'Rice',packSize:500,packUnit:'g'}],stock,freezerMeals:[unlinked],purchases:[]};
  const ctx=createRecipeCostContext(source,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,pricing:new Map([['rice',{usualCents:300,observations:[]} ]])});
  const observed=vi.fn();
  function Harness(){const [current,setCurrent]=useState(unlinked);return <RecipeCost meal={current} context={ctx} diagnostics
    onAssignRecipeStock={async request=>{observed(request);const {ingredients}=planRecipeStockAssignment({...source,freezerMeals:[current]},request);setCurrent({...current,recipeIngredients:ingredients});return true;}} {...locale('es')}/>;}
  const {container}=render(<Harness/>);
  fireEvent.click(screen.getByText('Calcular precio por ración'));
  expect(screen.queryByText('Asocia un producto de la despensa')).toBeNull();
  const associate=screen.getByRole('button',{name:'Asociar producto de la despensa: Rice'});
  fireEvent.click(associate);
  let form=within(container.querySelector('.recipe-cost-assignment'));
  fireEvent.change(form.getByRole('combobox'),{target:{value:'rice'}});
  expect(form.getByRole('checkbox').checked).toBe(true);
  expect(observed).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole('button',{name:'Cancelar'}));
  expect(observed).not.toHaveBeenCalled();
  fireEvent.click(associate);
  form=within(container.querySelector('.recipe-cost-assignment'));
  fireEvent.change(form.getByRole('combobox'),{target:{value:'rice'}});
  fireEvent.click(form.getByRole('button',{name:'Guardar'}));
  await waitFor(()=>expect(observed).toHaveBeenCalledExactlyOnceWith({mealId:meal.id,index:1,expectedIngredients:unlinked.recipeIngredients,productId:'rice',reuseMapping:true}));
  await waitFor(()=>expect(container.querySelector('.recipe-cost')).not.toBeNull());
  expect(screen.queryByText('Calcular precio por ración')).toBeNull();
  expect(stock[0].closed).toBe(0);
});

test('ignores a missing ingredient directly in recipe detail with one click, keeps other data and recalculates',async()=>{
  const incomplete={...meal,recipeIngredients:[{name:'Salz',qty:'nach Geschmack',unit:''},...meal.recipeIngredients,{name:'Butter',qty:1,unit:'EL'}]};
  const observed=vi.fn();
  function Harness(){
    const [current,setCurrent]=useState(incomplete);
    return <RecipeCost meal={current} context={context} diagnostics
      onIgnoreRecipeCost={async request=>{
        observed(request);
        const {ingredients}=planRecipeCostExclusion({freezerMeals:[current]},request);
        setCurrent({...current,recipeIngredients:ingredients});return true;
      }} {...locale('es')}/>;
  }
  const {container}=render(<Harness/>);
  fireEvent.click(screen.getByText('Calcular precio por ración'));
  fireEvent.click(screen.getByRole('button',{name:'Ignorar ingrediente 3 para el cálculo del precio: Butter'}));
  await waitFor(()=>expect(observed).toHaveBeenCalledExactlyOnceWith({mealId:meal.id,index:2,expectedIngredients:incomplete.recipeIngredients,ignoreCost:true}));
  await waitFor(()=>expect(container.querySelector('.recipe-cost')).not.toBeNull());
  expect(screen.getByText('Ingredientes excluidos: 2')).toBeTruthy();
  expect(screen.queryByText('Calcular precio por ración')).toBeNull();
  expect(incomplete.recipeIngredients[2]).toEqual({name:'Butter',qty:1,unit:'EL'});
  const excluded=container.querySelector('.recipe-cost-exclusions');
  expect(excluded.open).toBe(true);
  fireEvent.click(within(excluded).getByRole('button',{name:'Volver a incluir ingrediente 3 en el cálculo del precio: Butter'}));
  await waitFor(()=>expect(observed).toHaveBeenCalledTimes(2));
  expect(observed.mock.calls[1][0]).toEqual({mealId:meal.id,index:2,expectedIngredients:[...incomplete.recipeIngredients.slice(0,2),{...incomplete.recipeIngredients[2],ignoreCost:true}],ignoreCost:false});
  await waitFor(()=>expect(container.querySelector('.recipe-cost')).toBeNull());
  expect(screen.getByText('Calcular precio por ración')).toBeTruthy();
});
test('failed direct ignore leaves the ingredient visible, permits retry, and disables actions during sync',async()=>{
  const incomplete={...meal,recipeIngredients:[...meal.recipeIngredients,{name:'Butter',qty:1,unit:'EL'}]};
  const save=vi.fn().mockResolvedValue(false);
  const props={meal:incomplete,context,diagnostics:true,onIgnoreRecipeCost:save,...locale('es')};
  const {rerender}=render(<RecipeCost {...props}/>);
  fireEvent.click(screen.getByText('Calcular precio por ración'));
  const button=screen.getByRole('button',{name:'Ignorar ingrediente 2 para el cálculo del precio: Butter'});
  fireEvent.click(button);
  await waitFor(()=>expect(screen.getByRole('alert')).toBeTruthy());
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  await waitFor(()=>expect(save).toHaveBeenCalledTimes(2));
  rerender(<RecipeCost {...props} assignmentDisabled/>);
  expect(button.disabled).toBe(true);
});
test('direct cost exclusion rejects stale ingredient snapshots and preserves recipe fields',()=>{
  const before={...meal,recipeIngredients:[...meal.recipeIngredients,{name:'Butter',qty:1,unit:'EL'}]};
  const data={freezerMeals:[before]};
  expect(()=>planRecipeCostExclusion(data,{mealId:meal.id,index:0,expectedIngredients:meal.recipeIngredients,ignoreCost:true})).toThrow();
  expect(planRecipeCostExclusion(data,{mealId:meal.id,index:1,expectedIngredients:before.recipeIngredients,ignoreCost:true}).ingredients)
    .toEqual([before.recipeIngredients[0],{...before.recipeIngredients[1],ignoreCost:true}]);
});

test('multiple unresolved rows retain distinct assignment and ignore controls during rerender',()=>{
  const incomplete={...meal,recipeIngredients:[{name:'Salz',qty:'nach Geschmack',unit:''},{name:'Rice',qty:500,unit:'g'},{name:'Oil',qty:10,unit:'ml'}]};
  const props={meal:incomplete,context,diagnostics:true,onAssignRecipeStock:vi.fn(),onIgnoreRecipeCost:vi.fn(),...locale('es')};
  const {rerender}=render(<RecipeCost {...props}/>);
  fireEvent.click(screen.getByText('Calcular precio por ración'));
  for(const disabled of [true,false,true,false]){
    rerender(<RecipeCost {...props} assignmentDisabled={disabled}/>);
    for(const [index,name] of [[2,'Rice'],[3,'Oil']]){
      expect(screen.getAllByRole('button',{name:'Asociar producto de la despensa: '+name,exact:true})).toHaveLength(1);
      expect(screen.getAllByRole('button',{name:'Ignorar ingrediente '+index+' para el cálculo del precio: '+name,exact:true})).toHaveLength(1);
    }
  }
});

test('enters a user-provided average item weight directly from price diagnostics and recomputes without navigation',async()=>{
  const id='product-00000000-0000-4000-8000-000000000001';
  const product={id,name:'Zwiebeln gelb',ean:'',categoryId:null,defaultLocationId:null,packSize:750,packUnit:'g',stockUnit:'bags'};
  const price={usualCents:179,targetCents:0,usualRetailer:'Rewe',observations:[]};
  const source={...data,products:[product],stock:[],retailers:[],purchases:[]};
  const recipe={...meal,recipeIngredients:[{name:'Zwiebel',qty:1,unit:'',productId:id}]};
  const onSave=vi.fn();
  const {contextualProductPriceEdit}=await import('../../src/features/catalog/contextualProductPrice.js');
  function Harness(){
    const [current,setCurrent]=useState(source);
    const pricing=new Map([[id,price]]);
    const context=createRecipeCostContext(current,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,pricing});
    return <RecipeCost meal={recipe} context={context} diagnostics onSaveProductPrice={async input=>{
      onSave(input);
      const request=contextualProductPriceEdit(input,current,pricing,[]);
      if(!request)return false;
      setCurrent({...current,products:[request.product]});return true;
    }} {...locale('es')}/>;
  }
  render(<Harness/>);
  fireEvent.click(screen.getByText('Calcular precio por ración'));
  fireEvent.click(screen.getByRole('button',{name:'Indicar peso medio: Zwiebeln gelb'}));
  expect(screen.queryByLabelText('Precio habitual (€)')).toBeNull();
  expect(screen.getByLabelText('Peso medio por unidad (g)').value).toBe('');
  fireEvent.change(screen.getByLabelText('Peso medio por unidad (g)'),{target:{value:'100'}});
  fireEvent.click(screen.getByRole('button',{name:'Guardar',exact:true}));
  await waitFor(()=>expect(screen.getByText(/Estimación: 0,06\s*€ por porción/u)).toBeTruthy());
  expect(onSave).toHaveBeenCalledWith({observed:{expectedProduct:product,expectedOffer:price},changes:{averageItemGrams:'100'}});
  expect(screen.getByText('Incluye pesos medios por unidad')).toBeTruthy();
});

test('enters a compatible missing package and usual supermarket price together, and preserves association and ignored fields',async()=>{
  const id='product-00000000-0000-4000-8000-000000000001';
  const product={id,name:'Fixture oil',ean:'',categoryId:null,defaultLocationId:null,packSize:null,packUnit:null,stockUnit:'packages'};
  const source={...data,products:[product],stock:[],retailers:[],purchases:[]};
  const recipe={...meal,recipeIngredients:[{name:'Salz',qty:'nach Geschmack',unit:'',ignoreCost:true},{name:'Oil',qty:250,unit:'ml',productId:id}]};
  const onSave=vi.fn();
  const {contextualProductPriceEdit}=await import('../../src/features/catalog/contextualProductPrice.js');
  function Harness(){
    const [current,setCurrent]=useState(source);
    const [pricing,setPricing]=useState(new Map());
    const context=createRecipeCostContext(current,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,pricing});
    return <RecipeCost meal={recipe} context={context} diagnostics onSaveProductPrice={async input=>{
      const request=contextualProductPriceEdit(input,current,pricing,[]);
      if(!request)return false;
      onSave(request);
      setCurrent({...current,products:[request.product]});setPricing(new Map([[id,request.offer]]));return true;
    }} {...locale('de')}/>;
  }
  render(<Harness/>);
  fireEvent.click(screen.getByText('Preis pro Portion berechnen'));
  fireEvent.click(screen.getByRole('button',{name:'Preisdaten ergänzen: Fixture oil'}));
  const unit=screen.getByLabelText('Einheit');
  expect([...unit.options].map(option=>option.value)).toEqual(['','ml']);
  fireEvent.change(unit,{target:{value:'ml'}});
  fireEvent.change(screen.getByLabelText('Packungsgröße'),{target:{value:'500'}});
  fireEvent.change(screen.getByLabelText('Üblicher Preis (€)'),{target:{value:'4.00'}});
  fireEvent.change(screen.getByLabelText('Supermarkt des üblichen Preises'),{target:{value:'Lidl'}});
  fireEvent.click(screen.getByRole('button',{name:'Speichern',exact:true}));
  await waitFor(()=>expect(screen.getByText(/Geschätzt 0,50\s*€ pro Portion/u)).toBeTruthy());
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({product:{...product,packSize:500,packUnit:'ml'},
    offer:{usualCents:400,targetCents:0,observations:[],usualRetailer:'Lidl'}}));
  expect(recipe.recipeIngredients[1].productId).toBe(id);
  expect(screen.getByText('Ausgeschlossene Zutaten: 1')).toBeTruthy();
});

test('shows approximate recipe container amounts using the actual stated per-can quantity, not a different catalog package',()=>{
  const produce={...data,products:[{id:'rice',packUnit:'g',packSize:500}],purchases:[]};
  const context=createRecipeCostContext(produce,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,
    pricing:new Map([['rice',{usualCents:250,targetCents:0,observations:[]}]])});
  const byPack={...meal,recipeIngredients:[{name:'geschälte Tomaten (je ca. 400 g)',qty:2,unit:'Dosen',productId:'rice'}]};
  const {rerender}=render(<RecipeCost meal={byPack} context={context} diagnostics {...locale('es')}/>);
  expect(screen.getByText('Usa cantidades aproximadas por envase de la receta')).toBeTruthy();
  expect(screen.getByText(/Estimación: 1,00\s*€ por porción/u)).toBeTruthy();
  const edit=vi.fn();
  rerender(<RecipeCost meal={{...byPack,recipeIngredients:[{...byPack.recipeIngredients[0],name:'Tomatoes (400 g)'}]}} context={context}
    diagnostics onEditRecipeQuantity={edit} {...locale('es')}/>);
  fireEvent.click(screen.getByText('Calcular precio por ración'));
  fireEvent.click(screen.getByRole('button',{name:'Corregir cantidad en la receta: Tomatoes (400 g)'}));
  expect(edit).toHaveBeenCalledWith(0);
  expect(produce.products[0].packSize).toBe(500);
});

test('names the specific counted clove unit in the contextual average-weight editor and uses confirmed grams',()=>{
  const produce={...data,products:[{id:'rice',name:'Knoblauch',packUnit:'g',packSize:200}],purchases:[]};
  const pricing=new Map([['rice',{usualCents:119,targetCents:0,observations:[]}]]);
  const ctx=product=>createRecipeCostContext({...produce,products:[product]},{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,pricing});
  const byClove={...meal,recipeIngredients:[{name:'Knoblauch',qty:2,unit:'Zehen',productId:'rice'}]};
  const {rerender}=render(<RecipeCost meal={byClove} context={ctx(produce.products[0])} diagnostics onSaveProductPrice={vi.fn()} {...locale('de')}/>);
  fireEvent.click(screen.getByText('Preis pro Portion berechnen'));
  fireEvent.click(screen.getByRole('button',{name:'Stückgewicht angeben (Zehen): Knoblauch'}));
  expect(screen.getByLabelText('Durchschnittsgewicht der Zähleinheit (Zehen) in g')).toBeTruthy();
  rerender(<RecipeCost meal={byClove} context={ctx({...produce.products[0],averageItemGrams:7})} diagnostics {...locale('de')}/>);
  expect(screen.getByText(/Geschätzt 0,02\s*€ pro Portion/u)).toBeTruthy();
});

test('calculates blank-unit cinnamon stick count against a confirmed four-piece pack without editing quantity',()=>{
  const produce={...data,products:[{id:'rice',name:'Zimtstangen',packUnit:'pieces',packSize:4}],purchases:[]};
  const context=createRecipeCostContext(produce,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,
    pricing:new Map([['rice',{usualCents:229,targetCents:0,observations:[]}]])});
  const byPiece={...meal,recipeServings:10,recipeIngredients:[{name:'Zimtstangen',qty:2,unit:'',productId:'rice'}]};
  const onSave=vi.fn();
  render(<RecipeCost meal={byPiece} context={context} diagnostics onSaveProductPrice={onSave} {...locale('de')}/>);
  expect(screen.getByText(/Geschätzt 0,12\s*€ pro Portion/u)).toBeTruthy();
  expect(screen.queryByText('Preis pro Portion berechnen')).toBeNull();
  expect(onSave).not.toHaveBeenCalled();
  expect(byPiece.recipeIngredients[0]).toEqual({name:'Zimtstangen',qty:2,unit:'',productId:'rice'});
});

test.each([
  ['de','Produktkatalog durchsuchen (auch ohne Bestand)','Produkt 1','Speichern','Abbrechen'],
  ['es','Buscar en el catálogo (también sin existencias)','Producto 1','Guardar','Cancelar'],
  ['en','Search catalogue (including out-of-stock products)','Product 1','Save','Cancel']
])('catalog-only and zero-stock products are selectable alphabetically in %s without inventory writes',async(lang,searchLabel,selectLabel,saveLabel,cancelLabel)=>{
  const fresh={id:'product-fresh',name:'Paprika',ean:'1234567890123',packSize:500,packUnit:'g'};
  const spice={id:'product-spice',name:'Paprika – edelsüß',packSize:100,packUnit:'g'};
  const zero={id:'product-zero',name:'Aubergine',packSize:500,packUnit:'g'};
  const unlinked={...meal,recipeIngredients:[{name:'Paprika',qty:500,unit:'g'}]};
  const stock=[{id:'spice-stock',productId:spice.id,name:spice.name,closed:5,opened:0},
    {id:'zero-stock',productId:zero.id,name:zero.name,closed:0,opened:0}];
  const source={...data,products:[spice,fresh,zero],stock,freezerMeals:[unlinked],purchases:[]};
  const snapshot=structuredClone(source);
  const ctx=createRecipeCostContext(source,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,
    pricing:new Map([[fresh.id,{usualCents:239,observations:[]}],[spice.id,{usualCents:99,observations:[]}],[zero.id,{usualCents:179,observations:[]}]])});
  const observed=vi.fn();
  const t=i18n.forLocale(lang).t;
  function Harness(){
    const [current,setCurrent]=useState(unlinked);
    return <RecipeCost meal={current} context={ctx} diagnostics onAssignRecipeStock={async request=>{
      observed(request);
      const {ingredients}=planRecipeStockAssignment({...source,freezerMeals:[current]},request);
      setCurrent({...current,recipeIngredients:ingredients});return true;
    }} {...locale(lang)}/>;
  }
  const {container}=render(<Harness/>);
  fireEvent.click(screen.getByText(t('recipeCost.calculate')));
  const open=()=>fireEvent.click(screen.getByRole('button',{name:t('recipeCost.associateNamed',{name:'Paprika'})}));
  open();
  let panel=within(container.querySelector('.recipe-cost-assignment'));
  const opts=panel.getAllByRole('option');
  expect(opts.slice(1).map(option=>option.value)).toEqual([zero.id,fresh.id,spice.id]);
  expect(opts.slice(1).map(option=>option.textContent)).toEqual(['Aubergine · 500 g','Paprika · 500 g','Paprika – edelsüß · 100 g']);
  fireEvent.change(panel.getByRole('searchbox',{name:searchLabel}),{target:{value:'paprika'}});
  expect(panel.getAllByRole('option').slice(1).map(option=>option.value)).toEqual([fresh.id,spice.id]);
  fireEvent.change(panel.getByRole('combobox',{name:selectLabel}),{target:{value:fresh.id}});
  expect(observed).not.toHaveBeenCalled();
  fireEvent.click(panel.getByRole('button',{name:cancelLabel}));
  expect(observed).not.toHaveBeenCalled();
  open();
  panel=within(container.querySelector('.recipe-cost-assignment'));
  fireEvent.change(panel.getByRole('searchbox',{name:searchLabel}),{target:{value:fresh.ean}});
  fireEvent.click(panel.getByRole('button',{name:'Paprika · 500 g',exact:true}));
  expect(panel.getByRole('combobox',{name:selectLabel}).value).toBe(fresh.id);
  fireEvent.click(panel.getByRole('button',{name:saveLabel}));
  await waitFor(()=>expect(observed).toHaveBeenCalledExactlyOnceWith({mealId:meal.id,index:0,
    expectedIngredients:unlinked.recipeIngredients,productId:fresh.id,reuseMapping:true}));
  await waitFor(()=>expect(container.querySelector('.recipe-cost')).not.toBeNull());
  expect(container.querySelector('.recipe-cost').textContent).toContain(t('recipeCost.perServing',{amount:createLocaleFormatters(lang).formatEur(0.60)}));
  expect(source).toEqual(snapshot);
});

test('enters package label litres directly in the recipe and preserves the volume ingredient',async()=>{
  const id='product-00000000-0000-4000-8000-000000000001';
  const product={id,name:'Gemüsebrühe',ean:'',categoryId:null,defaultLocationId:null,packSize:150,packUnit:'g',stockUnit:'packages'};
  const price={usualCents:149,targetCents:0,observations:[]};
  const source={...data,products:[product],stock:[],retailers:[],purchases:[]};
  const recipe={...meal,recipeServings:1,recipeIngredients:[{name:'Gemüsebrühe',qty:500,unit:'ml',productId:id}]};
  const save=vi.fn();
  const {contextualProductPriceEdit}=await import('../../src/features/catalog/contextualProductPrice.js');
  function Harness(){
    const [current,setCurrent]=useState(source);
    const pricing=new Map([[id,price]]);
    const context=createRecipeCostContext(current,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,pricing});
    return <RecipeCost meal={recipe} context={context} diagnostics onSaveProductPrice={async input=>{
      const request=contextualProductPriceEdit(input,current,pricing,[]);
      if(!request)return false;
      save(request);setCurrent({...current,products:[request.product]});return true;
    }} {...locale('es')}/>;
  }
  render(<Harness/>);
  fireEvent.click(screen.getByText('Calcular precio por ración'));
  fireEvent.click(screen.getByRole('button',{name:'Revisar envase y precio: Gemüsebrühe'}));
  expect(screen.queryByLabelText('Precio habitual (€)')).toBeNull();
  fireEvent.change(screen.getByLabelText('Litros preparados por envase'),{target:{value:'7.5'}});
  fireEvent.click(screen.getByRole('button',{name:'Guardar',exact:true}));
  await waitFor(()=>expect(screen.getByText(/Estimación: 0,10\s*€ por porción/u)).toBeTruthy());
  expect(save).toHaveBeenCalledWith({id,expectedProduct:product,expectedOffer:price,product:{...product,preparedYield:{grams:150,liters:7.5}},offer:price});
  expect(recipe.recipeIngredients[0]).toMatchObject({qty:500,unit:'ml'});
});

test('resolves a compatible-price dead end directly without changing recipe or reassociating',async()=>{
  const id='product-00000000-0000-4000-8000-000000000001';
  const product={id,name:'Kochsahne',ean:'',categoryId:null,defaultLocationId:null,packSize:200,packUnit:'g',stockUnit:'packages'};
  const source={...data,products:[product],stock:[],retailers:[],purchases:[]};
  const recipe={...meal,recipeServings:1,recipeIngredients:[{name:'Sahne zum Kochen',qty:100,unit:'ml',productId:id}]};
  const onEditRecipeQuantity=vi.fn(),save=vi.fn();
  const {contextualProductPriceEdit}=await import('../../src/features/catalog/contextualProductPrice.js');
  function Harness(){
    const [current,setCurrent]=useState(source);
    const [pricing,setPricing]=useState(new Map());
    const context=createRecipeCostContext(current,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,pricing});
    return <RecipeCost meal={recipe} context={context} diagnostics onEditRecipeQuantity={onEditRecipeQuantity}
      onSaveProductPrice={async input=>{
      const request=contextualProductPriceEdit(input,current,pricing,[]);
      if(!request)return false;
      save(request);setCurrent({...current,products:[request.product]});setPricing(new Map([[id,request.offer]]));return true;
    }} {...locale('es')}/>;
  }
  render(<Harness/>);
  fireEvent.click(screen.getByText('Calcular precio por ración'));
  expect(screen.getByText('La unidad del ingrediente no coincide con la del producto')).toBeTruthy();
  expect(screen.getByRole('button',{name:'Corregir cantidad en la receta: Sahne zum Kochen'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Revisar envase y precio: Kochsahne'}));
  expect(screen.getByLabelText('Unidad',{exact:true}).value).toBe('g');
  fireEvent.change(screen.getByLabelText('Unidad',{exact:true}),{target:{value:'ml'}});
  fireEvent.change(screen.getByLabelText('Precio habitual (€)',{exact:true}),{target:{value:'1.40'}});
  fireEvent.click(screen.getByRole('button',{name:'Guardar',exact:true}));
  await waitFor(()=>expect(screen.getByText(/Estimación: 0,70\s*€ por porción/u)).toBeTruthy());
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0][0]).toMatchObject({product:{...product,packUnit:'ml'},offer:{usualCents:140}});
  expect(recipe.recipeIngredients[0]).toEqual({name:'Sahne zum Kochen',qty:100,unit:'ml',productId:id});
});


test('asks for an explicit gram equivalence for a heaped tablespoon, saves product evidence and keeps the original recipe quantity',async()=>{
  const cocoa={id:'rice',name:'Kakaopulver',packUnit:'g',packSize:200,averageItemGrams:5,recipeSpoonGrams:{el:5,tl:2}};
  const recipe={...meal,recipeServings:2,recipeIngredients:[{name:'Kakaopulver, ungesüßt, gehäuft',productId:'rice',qty:2,unit:'EL'}]};
  const knownPricing=new Map([['rice',{usualCents:400,targetCents:0,observations:[]}]]);
  const save=vi.fn();
  function Harness(){
    const [product,setProduct]=useState(cocoa);
    const current={...data,products:[product],purchases:[]};
    const context=createRecipeCostContext(current,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date,pricing:knownPricing});
    return <RecipeCost meal={recipe} context={context} diagnostics onSaveProductPrice={async input=>{
      save(input);setProduct({...product,recipeSpoonGrams:{...product.recipeSpoonGrams,elHeaped:Number(input.changes.recipeSpoonGrams.elHeaped)}});return true;
    }} {...locale('es')}/>;
  }
  render(<Harness/>);
  fireEvent.click(screen.getByText('Calcular precio por ración'));
  fireEvent.click(screen.getByRole('button',{name:/Indicar gramos por EL colmada.*Kakaopulver/u}));
  const field=screen.getByRole('spinbutton',{name:'Peso de 1 EL colmada (g)'});
  expect(field.value).toBe('');
  fireEvent.change(field,{target:{value:'8'}});
  fireEvent.click(screen.getByRole('button',{name:'Guardar'}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith(expect.objectContaining({changes:{recipeSpoonGrams:{el:5,tl:2,elHeaped:'8'}}})));
  expect(screen.getByText(/Estimación: 0,16\s*€ por porción/u)).toBeTruthy();
  expect(screen.getByText('Incluye pesos de cucharadas')).toBeTruthy();
  expect(recipe.recipeIngredients[0]).toEqual({name:'Kakaopulver, ungesüßt, gehäuft',productId:'rice',qty:2,unit:'EL'});
});


test('can restore one of several previously excluded ingredients without a valid price or leaving recipe detail',async()=>{
  const excluded={...meal,recipeIngredients:[{...meal.recipeIngredients[0],ignoreCost:true},{name:'Salz',qty:'nach Geschmack'}]};
  const save=vi.fn().mockResolvedValue(false);
  const {container}=render(<RecipeCost meal={excluded} context={context} diagnostics onIgnoreRecipeCost={save} {...locale('es')}/>);
  expect(container.querySelector('.recipe-cost')).toBeNull();
  const disclosure=container.querySelector('.recipe-cost-exclusions');
  expect(disclosure.open).toBe(false);
  fireEvent.click(within(disclosure).getByText('Ingredientes excluidos: 2'));
  await waitFor(()=>expect(disclosure.open).toBe(true));
  fireEvent.click(within(disclosure).getByRole('button',{name:'Volver a incluir ingrediente 1 en el cálculo del precio: Rice'}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith({mealId:meal.id,index:0,expectedIngredients:excluded.recipeIngredients,ignoreCost:false}));
  await waitFor(()=>expect(within(disclosure).getByRole('alert')).toBeTruthy());
  expect(disclosure.open).toBe(true);
  expect(excluded.recipeIngredients[0].ignoreCost).toBe(true);
});
