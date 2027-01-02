import { expect,test } from 'vitest';
import { recommendationIntentPlan, plannedIntentsPlan, linkedShoppingForRecipeEdit, linkedShoppingRows, linkedShoppingScope } from '../../src/features/shopping/linkedRecipeShopping.js';
import { createRecipeDetailsDraft, serializeRecipeDetails } from '../../src/features/recipes/recipeDetails.js';

const meal=(id,ingredients)=>({id,name:'Recipe '+id,recipeServings:2,recipeIngredients:ingredients});
const bean={name:'Beans',qty:400,unit:'g'};
const rice={name:'Rice',qty:200,unit:'g'};
const stock=[{id:'beans',name:'Beans',closed:1,opened:0,packSize:500,packUnit:'g'}];
const manual={id:'manual',name:'Tea',qty:2,done:false};
const old={id:'physical-manual:["old","g"]',name:'Old',qty:50,unit:'g',done:false};
const initial=()=>({stock,products:[],shopping:[manual,old],cooks:[],freezerMeals:[meal('a',[bean,rice])]});
function apply(data,change) {
  const next=structuredClone(data);
  for(const entry of change.recipes||[]) {
    const target=next.freezerMeals.find(m=>m.id===entry.id);
    Object.assign(target,{shoppingIntents:entry.intents,recipeIngredients:entry.ingredients});
  }
  for(const item of change.shopping) {
    next.shopping=next.shopping.filter(row=>row.id!==item.id);
    if(item.next) next.shopping.push(item.next);
  }
  return next;
}

test('persists zero-shortage target, adds newly unmet ingredient when desired servings rise, shrinks/removes when target falls',()=>{
  let data=initial();
  data.freezerMeals[0].recipeIngredients=[bean];
  const initialPlan=recommendationIntentPlan(data,'a',2);
  expect(initialPlan.shopping).toEqual([]);
  data=apply(data,initialPlan);
  expect(data.freezerMeals[0].shoppingIntents).toEqual([{id:'recommendation',targetServings:2}]);
  const increase=recommendationIntentPlan(data,'a',8);
  expect(increase.shopping.map(x=>x.next)).toEqual([expect.objectContaining({name:'Beans',qty:1100,recipeLink:expect.objectContaining({targetServings:8})})]);
  data=apply(data,increase);
  expect(recommendationIntentPlan(data,'a',8).shopping).toEqual([]);
  const decrease=recommendationIntentPlan(data,'a',2);
  expect(decrease.shopping).toEqual([expect.objectContaining({next:null})]);
  data=apply(data,decrease);
  expect(data.shopping).toEqual([manual,old]);
  expect(data.stock).toEqual(stock);
});

test('rename and quantity edit preserve stable ingredient identity, removing the ingredient removes only its line',()=>{
  let data=apply(initial(),recommendationIntentPlan(initial(),'a',2));
  const original=data.freezerMeals[0];
  const riceLine=data.shopping.find(row=>row.recipeLink);
  const draft=createRecipeDetailsDraft(original,true);
  draft.recipeIngredients[1].name='Basmati';
  draft.recipeIngredients[1].qty='300';
  const changes=serializeRecipeDetails(draft);
  const mutation=linkedShoppingForRecipeEdit(data,original,changes);
  expect(mutation.shopping).toEqual([{id:riceLine.id,expected:riceLine,next:expect.objectContaining({id:riceLine.id,name:'Basmati',qty:300})}]);
  data=apply(data,mutation);
  data.freezerMeals[0]={...original,...changes,shoppingIntents:mutation.intents};
  const removed={recipeIngredients:[data.freezerMeals[0].recipeIngredients[0]]};
  expect(linkedShoppingForRecipeEdit(data,data.freezerMeals[0],removed).shopping).toEqual([expect.objectContaining({id:riceLine.id,next:null})]);
  expect(linkedShoppingForRecipeEdit(data,data.freezerMeals[0],{recipeText:'new notes'})).toBeNull();
  expect(linkedShoppingScope(data).shopping).toContainEqual(manual);
});

test('shared stock is allocated only once across recipe intents; unrelated manual/snapshot rows are preserved',()=>{
  const data=initial();
  data.freezerMeals=[meal('a',[bean]),meal('b',[bean])];
  const a=apply(data,recommendationIntentPlan(data,'a',2));
  const b=apply(a,recommendationIntentPlan(a,'b',2));
  expect(linkedShoppingRows(b)).toEqual([expect.objectContaining({name:'Beans',qty:300,recipeLink:expect.objectContaining({recipeId:'b'})})]);
  const up=apply(b,recommendationIntentPlan(b,'a',4));
  expect(up.shopping.filter(row=>row.recipeLink).reduce((sum,row)=>sum+row.qty,0)).toBe(700);
  expect(up.shopping).toContainEqual(manual);
  expect(up.shopping).toContainEqual(old);
});

test('explicit source changes do not resurrect manually removed requirements belonging to another cooking source',()=>{
  let data=initial();
  data.stock=[];
  data.freezerMeals[0].recipeIngredients=[bean];
  data.cooks=[{id:'cook:1',slot:1,mealId:'a',instanceId:'fixture'}];
  data.freezerMeals[0].shoppingIntents=[{id:'cook:fixture',targetServings:null,omit:['legacy:0']}];
  const linked=recommendationIntentPlan(data,'a',2);
  expect(linked.shopping).toHaveLength(1);
  expect(linked.shopping[0].next.recipeLink.sourceId).toBe('recommendation');
  data=apply(data,linked);
  const stop=recommendationIntentPlan(data,'a',2,true);
  expect(stop.shopping).toEqual([expect.objectContaining({id:linked.shopping[0].id,next:null})]);
  expect(stop.recipes[0].intents).toEqual([{id:'cook:fixture',targetServings:null,omit:['legacy:0']}]);
});

test('increasing A can uncover a previously covered B source; decreasing A removes B shortage again',()=>{
  let data=initial();
  data.stock=[{...stock[0],closed:2}];
  data.freezerMeals=[meal('a',[bean]),meal('b',[bean])];
  data=apply(data,recommendationIntentPlan(data,'a',2));
  data=apply(data,recommendationIntentPlan(data,'b',2));
  expect(data.shopping).toEqual([manual,old]);
  data=apply(data,recommendationIntentPlan(data,'a',4));
  expect(data.shopping.filter(row=>row.recipeLink)).toEqual([expect.objectContaining({qty:200,recipeLink:expect.objectContaining({recipeId:'b'})})]);
  data=apply(data,recommendationIntentPlan(data,'a',2));
  expect(data.shopping).toEqual([manual,old]);
});
test('a fully covered cooking slot can be explicitly tracked and later create missing stock on saved recipe change',()=>{
  let data=initial();
  data.freezerMeals[0].recipeIngredients=[bean];
  data.cooks=[{id:'cook:1',slot:1,mealId:'a',instanceId:'fixture'}];
  const activation=plannedIntentsPlan(data,[],[1]);
  expect(activation.shopping).toEqual([]);
  data=apply(data,activation);
  const oldRecipe=data.freezerMeals[0];
  const changes={recipeServings:8,recipeIngredients:[{...oldRecipe.recipeIngredients[0],qty:1600}]};
  const edit=linkedShoppingForRecipeEdit(data,oldRecipe,changes);
  expect(edit.shopping).toEqual([expect.objectContaining({next:expect.objectContaining({qty:1100,recipeLink:expect.objectContaining({sourceId:'cook:fixture',targetServings:8})})})]);
});

test('cart check stays for unchanged requirement and resets for changed portions or identity',()=>{
  let data=apply(initial(),recommendationIntentPlan(initial(),'a',8));
  data.shopping=data.shopping.map(row=>row.recipeLink?{...row,cartChecked:true}:row);
  expect(recommendationIntentPlan(data,'a',8).shopping).toEqual([]);
  const changed=recommendationIntentPlan(data,'a',4);
  expect(changed.shopping.length).toBeGreaterThan(0);
  expect(changed.shopping.every(row=>row.next===null||row.next.cartChecked===undefined)).toBe(true);
  const original=data.freezerMeals[0];
  const next=original.recipeIngredients.map((row,index)=>index===1?{...row,name:'Basmati'}:row);
  const edits=linkedShoppingForRecipeEdit(data,original,{recipeIngredients:next});
  expect(edits.shopping.find(row=>row.next?.name==='Basmati').next.cartChecked).toBeUndefined();
});

test('unchecked client snapshot explicitly resets a possible concurrent cart check on remapping an identical shortage',()=>{
  let data=initial();
  data.stock=[];
  data.freezerMeals[0].recipeIngredients=[rice];
  data=apply(data,recommendationIntentPlan(data,'a',2));
  const original=data.freezerMeals[0];
  const before=data.shopping.find(row=>row.recipeLink);
  const changes={recipeIngredients:original.recipeIngredients.map(row=>({...row,stockId:'new-placement'}))};
  const {shopping}=linkedShoppingForRecipeEdit(data,original,changes);
  expect(shopping).toEqual([{id:before.id,expected:before,next:before}]);
});

test('cost-only exclusion preserves linked shopping omissions, checked rows and all quantities',()=>{
  const data=initial();
  const original={...data.freezerMeals[0], shoppingIntents:[{id:'recommendation',targetServings:2,omit:['legacy:1']}]};
  data.freezerMeals=[original];
  data.shopping=[...data.shopping,...linkedShoppingRows(data).map(row=>({...row,cartChecked:true}))];
  const changed=original.recipeIngredients.map((item,index)=>index===0 ? {...item,ignoreCost:true}:item);
  expect(linkedShoppingForRecipeEdit(data,original,{recipeIngredients:changed})).toEqual({
    scope:linkedShoppingScope(data), shopping:[], intents:original.shoppingIntents
  });
  const changedQuantity=changed.map((item,index)=>index===0?{...item,qty:1200}:item);
  const realEdit=linkedShoppingForRecipeEdit(data,original,{recipeIngredients:changedQuantity});
  expect(realEdit.intents[0].omit).toBeUndefined();
  expect(realEdit.shopping.length).toBeGreaterThan(0);
});
