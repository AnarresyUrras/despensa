import { describe, expect, it } from 'vitest';
import { groupKitchenLocationOptions, withKitchenLocationNames, withKitchenStockLocationNames } from '../../src/domain/kitchenLocationPresentation.js';

const locations = [{ id: 'a', name: 'Armario 1' }, { id: 'b', name: 'Armario 2' }, { id: 'c', name: 'Haustiere' }];
const kitchen = { walls: [{ name: 'Puzzle wand', furniture: [{ locationId: 'a' }, { locationId: 'a' }] },
  { name: 'Window', furniture: [{ locationId: 'a' }, { locationId: 'b' }] }] };

describe('kitchen location labels', () => {
  it('qualifies all assigned locations, deduplicates walls and leaves unassigned names intact', () => {
    const before = structuredClone(locations);
    expect(withKitchenLocationNames(locations, kitchen)).toEqual([
      { ...locations[0], displayName: 'Puzzle wand / Window – Armario 1' },
      { ...locations[1], displayName: 'Window – Armario 2' },
      locations[2]
    ]);
    expect(locations).toEqual(before);
    expect(withKitchenLocationNames(locations, undefined)).toEqual(locations);
  });
  it('updates after a wall rename or unlink, never doubles a prefix', () => {
    const renamed = structuredClone(kitchen);
    renamed.walls[0].name = 'New wall';
    renamed.walls[1].furniture[0].locationId = null;
    expect(withKitchenLocationNames(locations, renamed)[0].displayName).toBe('New wall – Armario 1');
    expect(withKitchenLocationNames([{ id: 'b', name: 'Window – Window – Armario 2' }], kitchen)[0].displayName).toBe('Window – Armario 2');
    renamed.walls[0].furniture = [];
    expect(withKitchenLocationNames(locations, renamed)[0]).toEqual(locations[0]);
  });
  it('uses the normalized ID and preserves canonical stock fields for purchase and inventory operations', () => {
    const stock = [{ id: 's1', locationId: 'a', location: 'old display', closed: 3 }, { id: 's2', location: 'Armario 2' }, { id: 's3', location: 'Haustiere' }];
    const before = structuredClone(stock);
    expect(withKitchenStockLocationNames(stock, withKitchenLocationNames(locations, kitchen))).toEqual([
      { ...stock[0], displayLocation: 'Puzzle wand / Window – Armario 1' },
      { ...stock[1], displayLocation: 'Window – Armario 2' }, stock[2]
    ]);
    expect(stock).toEqual(before);
  });
});

it('groups shared locations once, does not infer a wall from name punctuation, and sorts standalone choices', () => {
  const standalone = { id: 'd', name: 'Window – Shelf' };
  const shared = groupKitchenLocationOptions([locations[2], locations[1], standalone, locations[0]], kitchen, 'Other', 'en');
  expect(shared.map(group => [group.label, group.options.map(location => location.id)])).toEqual([
    ['Puzzle wand / Window', ['a']], ['Window', ['b']], ['Other', ['c', 'd']]
  ]);
  expect(groupKitchenLocationOptions([standalone, locations[2]], null, 'Other', 'en')[0].options.map(location => location.id)).toEqual(['c', 'd']);
});


it('uses the exact saved furniture labels rather than a translated or old storage name', () => {
  const choices = [{id:'a',name:'Armario 1'}, {id:'b',name:'Old shelf'}, {id:'c',name:'Keller'}];
  const plan = {walls:[{name:'Front',furniture:[
    {name:'Unterschrank',locationId:'a'}, {name:'Front – Oberschrank 2',locationId:'b'}
  ]},{name:'Side',furniture:[{name:'Obstschale',locationId:'a'}]}]};
  const before = structuredClone(choices);
  expect(withKitchenLocationNames(choices, plan)).toEqual([
    {...choices[0],displayName:'Front – Unterschrank; Side – Obstschale'},
    {...choices[1],displayName:'Front – Oberschrank 2'},choices[2]
  ]);
  expect(groupKitchenLocationOptions(choices,plan,'Other','es').flatMap(group=>group.options).map(x=>[x.id,x.displayName??x.name])).toEqual([
    ['b','Front – Oberschrank 2'],['a','Front – Unterschrank; Side – Obstschale'],['c','Keller']
  ]);
  expect(choices).toEqual(before);
  const renamed=structuredClone(plan);
  renamed.walls[0].furniture[1].name='Brotregal';
  expect(withKitchenLocationNames(choices,renamed)[1].displayName).toBe('Front – Brotregal');
  renamed.walls[0].furniture[1].locationId=null;
  expect(withKitchenLocationNames(choices,renamed)[1]).toEqual(choices[1]);
});


it('disambiguates identical furniture labels with storage aliases but deduplicates shared bindings', () => {
  const choices = [{id:'a',name:'Old A'},{id:'b',name:'Old B'}];
  const plan={walls:[{name:'Wall',furniture:[
    {name:'Cabinet',locationId:'a'}, {name:'Cabinet',locationId:'a'}, {name:'Cabinet',locationId:'b'}
  ]}]};
  const onlyA=withKitchenLocationNames([choices[0]],plan);
  expect(onlyA[0].displayName).toBe('Wall – Cabinet');
  expect(withKitchenLocationNames(choices,plan).map(x=>[x.id,x.displayName])).toEqual([
    ['a','Wall – Cabinet · Old A'],['b','Wall – Cabinet · Old B']
  ]);
});
