import { expect, it } from 'vitest';
import { getReceiptProductCandidates, prefillReceiptLine } from '../../src/features/spending/receiptProductQuickEntry.js';

const retailer={id:'retail-1',name:'Fixture Market',aliases:['Fixture alias']};
const p={id:'p1',name:'Fixture rice',ean:'1234567890123',defaultLocationId:'l1',packSize:500,packUnit:'g'};
const q={id:'p2',name:'Fixture beans',ean:'2345678901234',defaultLocationId:'l2',packSize:300,packUnit:'g'};
const data={products:[p,q],retailers:[retailer],locations:[{id:'l1'},{id:'l2'}],purchases:[{retailerId:retailer.id,lines:[{description:'RICE 500',productId:p.id,packSize:500,packUnit:'g'}]}]};
const line={id:'line1',description:'  Fixture  RICE ',destination:'',productId:'',locationId:'',packSize:'',packUnit:'',packageCount:''};
it('prefills a unique exact name, preserving unknown count without guessing',()=>{
  expect(prefillReceiptLine(line,'Fixture Market',data)).toMatchObject({destination:'existing',productId:p.id,locationId:'l1',packSize:500,packUnit:'g',packageCount:'',packMetadataSource:'product-default'});
});
it('uses only confirmed retailer-specific links, including retailer aliases',()=>{
  const alias={...line,description:'rice 500'};
  expect(prefillReceiptLine(alias,'Fixture alias',data).productId).toBe(p.id);
  expect(prefillReceiptLine(alias,'Another Market',data)).toEqual(alias);
});
it('does not auto-select a contradictory match, including historical removed products',()=>{
  const conflicting={...data,purchases:[{retailerId:retailer.id,lines:[{description:line.description,productId:q.id}]}]};
  expect(getReceiptProductCandidates(line,'Fixture Market',conflicting).map(x=>x.id)).toEqual([p.id,q.id]);
  expect(prefillReceiptLine(line,'Fixture Market',conflicting)).toEqual(line);
  conflicting.purchases[0].lines[0].productId='removed';
  expect(prefillReceiptLine(line,'Fixture Market',conflicting)).toEqual(line);
});
it('preserves explicit measured data and refuses stale locations or conflicting historic pack sizes',()=>{
  const measured={...line,packSize:'82',packUnit:'g',packageCount:'1',packMetadataSource:'receipt',receiptMeasured:{size:'82',unit:'g'}};
  expect(prefillReceiptLine(measured,'Fixture Market',data)).toMatchObject({packSize:'82',packUnit:'g',packageCount:'1',productId:p.id});
  const variable={...data,locations:[],purchases:[{retailerId:retailer.id,lines:[{description:'rice 500',productId:p.id,packSize:800,packUnit:'g'}]}]};
  expect(prefillReceiptLine(line,'Fixture Market',variable)).toMatchObject({locationId:'',packSize:'',packUnit:'',destination:'existing'});
});
it('does not change already assigned or manually edited drafts',()=>{
  for(const destination of ['new','existing','expense']){const changed={...line,destination,packSize:'300',packUnit:'g'};expect(prefillReceiptLine(changed,'Fixture Market',data)).toEqual(changed)}
});
