import { describe, expect, it } from 'vitest';
import { isPantryStockTransfer, observePantryTransfer, pantryTransferReceiptRecords } from '../../src/domain/pantryStockTransfer.js';
const loc = i => 'loc-10000000-0000-4000-8000-00000000000' + i;
const productId = 'product-10000000-0000-4000-8000-000000000009';
const product = { id:productId, name:'Fixture rice', stockUnit:'packages', packSize:400, packUnit:'g' };
const source = {id:'source',productId,locationId:loc(1),closed:3,opened:2,openedRemaining:500,remainingEstimated:true,min:0,expiry:'',notes:''};
const data = { products:[product], stock:[source], locations:[
  {id:loc(1),type:'custom',customName:'Shelf A'}, {id:loc(2),type:'custom',customName:'Shelf B'},
  {id:loc(3),type:'custom',customName:'Gefrierschrank'}
]};
const draft=observePantryTransfer(data,source.id);
const split = {stockId:source.id,expected:draft.expected,locationId:loc(2),destination:null,closed:1,opened:1,openedRemaining:200};
describe('pantry relocation contract',()=>{
  it('only offers pantry destinations with stable product and location IDs',()=>{
    expect(draft.locations).toEqual([{locationId:loc(2),destination:null}]);
    expect(observePantryTransfer({...data,stock:[{...source,freezerBoxId:'freezer-box:1'}]},source.id)).toBeNull();
    expect(observePantryTransfer({...data,stock:[source,{...source,id:'duplicate-1',locationId:loc(2)},{...source,id:'duplicate-2',locationId:loc(2)}]},source.id).locations).toEqual([]);
  });
  it('requires an explicitly conserved measured remainder for splitting opened packages',()=>{
    expect(isPantryStockTransfer(split)).toBe(true);
    for(const invalid of [{openedRemaining:10},{openedRemaining:450},{openedRemaining:null},{opened:0},{closed:4},{opened:3},{closed:0,opened:0,openedRemaining:null},{locationId:loc(1)}]) expect(isPantryStockTransfer({...split,...invalid})).toBe(false);
    expect(isPantryStockTransfer({...split,closed:3,opened:2,openedRemaining:500})).toBe(true);
    expect(isPantryStockTransfer({...split,closed:1,opened:0,openedRemaining:null})).toBe(true);
  });
  it('refuses merging incompatible destination observations or discarding source restock thresholds',()=>{
    const destination={stockId:'target',expected:{...draft.expected,locationId:loc(2),closed:1,opened:1,openedRemaining:200}};
    expect(isPantryStockTransfer({...split,destination})).toBe(true);
    for(const change of [{notes:'different'},{expiry:'2027-01-01'},{openedRemaining:null,remainingEstimated:false},{packSize:500}]) expect(isPantryStockTransfer({...split,destination:{...destination,expected:{...destination.expected,...change}}})).toBe(false);
    expect(isPantryStockTransfer({...split,destination,expected:{...draft.expected,min:1},closed:3,opened:2,openedRemaining:500})).toBe(false);
  });
  it('predicts expected record identities for whole, partial and merged operations',()=>{
    const op='10000000-0000-4000-8000-000000000008';
    expect(pantryTransferReceiptRecords(split,op)).toMatchObject({destinationStockId:'stock-'+op,sourceDeleted:false});
    expect(pantryTransferReceiptRecords({...split,closed:3,opened:2,openedRemaining:500},op)).toMatchObject({destinationStockId:'source',sourceDeleted:false});
    expect(pantryTransferReceiptRecords({...split,destination:{stockId:'target'},closed:3,opened:2,openedRemaining:500},op)).toMatchObject({destinationStockId:'target',sourceDeleted:true});
  });
});
