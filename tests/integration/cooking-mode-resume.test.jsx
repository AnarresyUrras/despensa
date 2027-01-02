import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { test, expect, vi } from 'vitest';
import App from '../../src/App.jsx';
import { renderApp, state } from '../helpers.jsx';
import { cookingDraftScope, startCookingDraft, restoreCookingDraft, updateCookingDraft, readCookingDraft, clearCookingDraft, restoreCookingTimers } from '../../src/features/cooking-mode/cookingDraftStore.js';

const meal = { id:'resume-recipe', name:'Fixture resume soup', portions:0, recipeServings:4,
  recipeIngredients:[{name:'Reis',qty:1000,unit:'g'}], recipeSteps:['Prepare','Simmer','Serve'] };
const cook = {id:'cook:1',slot:1,mealId:meal.id,instanceId:'resume-instance'};
const mode = () => screen.getByRole('main',{name:'Kochmodus'});
const button = name => within(mode()).getByRole('button',{name,exact:true});
const time = name => within(within(mode()).getByRole('group',{name})).getByRole('timer').textContent;
function addTimer(name, minutes) {
  fireEvent.click(button('Timer'));
  fireEvent.change(within(mode()).getByLabelText('Name'),{target:{value:name}});
  fireEvent.change(within(mode()).getByLabelText('Minuten'),{target:{value:String(minutes)}});
  fireEvent.click(button('Timer hinzufügen'));
}
test('restores active recipe, steps, ingredients, portions, running and paused timers across an app restart', () => {
  vi.useFakeTimers();
  try {
    let app = renderApp({freezerMeals:[meal],cooks:[cook]},'Übersicht');
    const before = state();
    fireEvent.click(within(screen.getByRole('article',{name:'Kochen 1'})).getByRole('button',{name:'Kochmodus starten'}));
    fireEvent.click(button('Portion reduzieren'));
    fireEvent.click(button('Zutaten'));
    fireEvent.click(within(mode()).getByRole('checkbox',{name:/Reis/}));
    fireEvent.click(button('Zubereitung'));
    fireEvent.click(button('Weiter'));
    addTimer('Simmer',25);
    addTimer('Rest',5);
    act(()=>vi.advanceTimersByTime(60000));
    fireEvent.click(button('Rest: Pause'));
    expect(time('Rest')).toBe('4:00');
    app.unmount();
    // Simulate process being stopped by the OS, without running any callbacks.
    vi.setSystemTime(Date.now()+10*60000);
    app=render(<App/>);
    expect(within(mode()).getByText('Schritt 2 von 3')).toBeTruthy();
    expect(within(mode()).getByLabelText('Portionen').textContent).toBe('3');
    expect(time('Simmer')).toBe('14:00');
    expect(time('Rest')).toBe('4:00');
    fireEvent.click(button('Zutaten'));
    expect(within(mode()).getByRole('checkbox',{name:/Reis/}).checked).toBe(true);
    fireEvent.click(button('Zubereitung'));
    expect(state()).toEqual(before);
    app.unmount();
    vi.setSystemTime(Date.now()+15*60000);
    app=render(<App/>);
    expect(time('Simmer')).toBe('0:00');
    expect(within(mode()).getByText(/Simmer: Zeit abgelaufen!/)).toBeTruthy();
    fireEvent.click(button('Stopp'));
    app.unmount();
    app=render(<App/>);
    expect(within(mode()).queryByRole('button',{name:'Stopp'})).toBeNull();
    expect(time('Simmer')).toBe('0:00');
    addTimer('Next',1);
    expect(time('Next')).toBe('1:00');
    fireEvent.click(button('Kochmodus verlassen'));
    app.unmount();
    render(<App/>);
    expect(screen.queryByRole('main',{name:'Kochmodus'})).toBeNull();
    expect(state()).toEqual(before);
  } finally { vi.useRealTimers(); }
});

test('scopes drafts to project, account and household and rejects stale cooking instances or recipe revisions', () => {
  const scope=cookingDraftScope('project','user','home');
  const other=cookingDraftScope('project','another','home');
  const otherHome=cookingDraftScope('project','user','other-home');
  const otherProject=cookingDraftScope('different','user','home');
  expect(startCookingDraft(scope,'first',meal,[cook],null,1)).toBe(true);
  expect(updateCookingDraft(scope,'first',{progress:{session:{currentStep:1}}})).toBe(true);
  for (const key of [other,otherHome,otherProject]) expect(restoreCookingDraft(key,[meal],[cook])).toBeNull();
  expect(restoreCookingDraft(scope,[meal],[cook])).toMatchObject({id:'first',slot:1,mealId:meal.id});
  expect(restoreCookingDraft(scope,[meal],[{...cook,instanceId:'different'}])).toBeNull();
  expect(readCookingDraft(scope,'first')).toBeNull();
  startCookingDraft(scope,'second',meal,[cook],null,1);
  expect(updateCookingDraft(scope,'first',{progress:{}})).toBe(false);
  clearCookingDraft(scope,'first');
  expect(readCookingDraft(scope,'second')).not.toBeNull();
  expect(restoreCookingDraft(scope,[{...meal,recipeSteps:['Changed']}],[cook])).toBeNull();
  startCookingDraft(scope,'third',meal,[cook],null,1);
  expect(restoreCookingDraft(scope,[meal],[])).toBeNull();
});

test('rejects invalid timer data and handles disabled persistence',()=>{
  const valid={id:1,name:'Timer',duration:60000,remaining:30000,deadline:null};
  expect(restoreCookingTimers({timers:[valid,{...valid,id:2,remaining:-1},{...valid,id:1}],dismissed:[1,1,3],soundEnabled:false}))
    .toEqual({timers:[valid],dismissed:[1],soundEnabled:false});
  expect(startCookingDraft(null,'a',meal,[],null)).toBe(false);
  expect(restoreCookingDraft(null,[meal],[])).toBeNull();
});

test('cooking drafts cannot follow a user into a different membership instance', () => {
  const old = cookingDraftScope('project', 'user', 'home', '00000000-0000-4000-8000-000000000101');
  const next = cookingDraftScope('project', 'user', 'home', '00000000-0000-4000-8000-000000000102');
  expect(startCookingDraft(old, 'prior', meal, [cook], null, 1)).toBe(true);
  expect(restoreCookingDraft(next, [meal], [cook])).toBeNull();
  expect(restoreCookingDraft(old, [meal], [cook])?.id).toBe('prior');
  expect(cookingDraftScope('project', 'user', 'home', 'invalid')).toBeNull();
});
