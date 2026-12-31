import {expect,test} from 'vitest';
import {inspectFlyerLayout,createFlyerLayoutProfile,validFlyerLayoutProfile,matchFlyerLayoutProfile,matchFlyerLayoutProfiles,extractFlyerPage} from '../../src/domain/flyers/flyerEvidence.js';
const b=(text,x,y,w=100,h=20)=>({text,score:.98,poly:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]});
const metadata={retailer:'Fixture',channel:'store',region:'DE',validFrom:'2027-01-01',validUntil:'2027-01-07'};
const input=(items,page=1,nativeItems=[])=>({items,nativeItems,page,width:1000,height:1500,metadata});
function triplet(x=100,y=250,current='1,49',old='1,69',deduction='-0,20 €'){
  return [b('Fixture beans',x,y),b('Je 500 g',x,y+22),b(deduction,x+30,y+50,150,40),b(old,x+65,y+95,50,22),b(current,x+42,y+120,95,50)];
}
const sampleOf=items=>inspectFlyerLayout(input(items));
const roleProfile=(items)=>{const s=sampleOf(items);return createFlyerLayoutProfile(s,s.proposed);};
test('inspect visible OCR prices, create geometry-only profile, match translated and changed actual prices',()=>{
  const sample=sampleOf(triplet());
  expect(sample.boxes.map(b=>[b.amountCents,b.roleHint])).toEqual([[20,'discount'],[169,'previous'],[149,'current']]);
  const profile=createFlyerLayoutProfile(sample,sample.proposed);
  expect(validFlyerLayoutProfile(profile)).toBe(true);
  expect(profile.kind).toBe('triplet');
  expect(JSON.stringify(profile)).not.toMatch(/Fixture|1,49|149|p1-|retailer|amountCents|text/);
  expect(matchFlyerLayoutProfile(sampleOf(triplet(600,800,'3,99','4,99','-1,00 €')),profile)).toBe(true);
  expect(extractFlyerPage({...input([...triplet(),...triplet(600,800,'3,99','4,99','-1,00 €')]),layoutProfile:profile}).map(r=>r.priceCents)).toEqual([149,399]);
});
test('fail closed on changed arithmetic, missing visible price, incompatible or ambiguous layouts',()=>{
  const profile=roleProfile(triplet());
  expect(matchFlyerLayoutProfile(sampleOf(triplet(100,250,'1,59')),profile)).toBe(false);
  expect(matchFlyerLayoutProfile(sampleOf(triplet().slice(0,-1)),profile)).toBe(false);
  expect(matchFlyerLayoutProfile(sampleOf([...triplet(),b('1,49',145,370,95,50)]),profile)).toBe(false);
  expect(matchFlyerLayoutProfile(sampleOf([...triplet(),b('2,99',700,700,110,50)]),profile)).toBe(false);
  const malformed=sampleOf(triplet());malformed.boxes[0].amountCents=21;
  expect(createFlyerLayoutProfile(malformed,malformed.proposed)).toBeNull();
  const hidden=inspectFlyerLayout(input(triplet().slice(0,-1),1,[b('1,49',142,370,95,50)]));
  expect(matchFlyerLayoutProfile(hidden,profile)).toBe(false);
});
test('single and triplet profiles cover mixed layouts only collectively, preserve unmatched evidence for review',()=>{
  const single=[b('Fixture cereal',600,700),b('Je 500 g',600,722),b('2,99',640,770,95,50)];
  const a=roleProfile(triplet()),s=roleProfile(single);
  expect(s.kind).toBe('single');
  const mixed=sampleOf([...triplet(),...single]);
  expect(matchFlyerLayoutProfile(mixed,a)).toBe(false);
  expect(matchFlyerLayoutProfile(mixed,s)).toBe(false);
  expect(matchFlyerLayoutProfiles(mixed,[a,s])).toHaveLength(2);
  expect(matchFlyerLayoutProfiles(mixed,[a,a,s])).toHaveLength(2);
  expect(extractFlyerPage({...input([...triplet(),...single]),layoutProfile:a}).map(r=>[r.priceCents,r.reasons.includes('nearby-ambiguous-evidence')])).toEqual([[149,false],[299,true]]);
});
test('strict storage validator rejects private fields, unsupported versions and out-of-bounds geometry',()=>{
  const p=roleProfile(triplet());
  for(const value of [null,{...p,retailer:'Fixture'},{...p,version:2},{...p,geometry:{...p.geometry,note:'text'}},{...p,geometry:{...p.geometry,current:{width:Infinity,height:.1}}},{...p,geometry:{...p.geometry,discount:{...p.geometry.discount,dx:10}}}]){
    expect(validFlyerLayoutProfile(value)).toBe(false);
    expect(matchFlyerLayoutProfile(sampleOf(triplet()),value)).toBe(false);
  }
});
test('manual correction selects visibly recognized amount as discount despite OCR missing the minus',()=>{
  const sample=sampleOf(triplet(100,250,'1,49','1,69','0,20 €'));
  const [discount,previous,current]=sample.boxes;
  const profile=createFlyerLayoutProfile(sample,{currentId:current.id,previousId:previous.id,discountId:discount.id});
  expect(profile?.kind).toBe('triplet');
  expect(matchFlyerLayoutProfile(sample,profile)).toBe(true);
  expect(extractFlyerPage({...input(triplet(100,250,'1,49','1,69','0,20 €')),layoutProfile:profile}).map(r=>r.priceCents)).toEqual([149]);
  expect(createFlyerLayoutProfile(sample,{currentId:previous.id,previousId:current.id,discountId:discount.id})).toBeNull();
});
test('manually assign old/current pair, but contradictory printed labels reject the selection',()=>{
  const items=triplet().filter((_,i)=>i!==2),sample=sampleOf(items);
  const [old,current]=sample.boxes;
  const p=createFlyerLayoutProfile(sample,{currentId:current.id,previousId:old.id});
  expect(p?.kind).toBe('pair');
  expect(matchFlyerLayoutProfile(sample,p)).toBe(true);
  const labelled=sampleOf([...items,b('jetzt',110,345,50,22)]);
  expect(createFlyerLayoutProfile(labelled,{currentId:current.id,previousId:old.id})).toBeNull();
});

test('geometry-only local storage survives corrupt, excessive and unavailable data and can be forgotten',async()=>{
  const {FLYER_PROFILE_STORAGE_KEY:key,loadFlyerLayoutProfiles,rememberFlyerLayoutProfile,forgetFlyerLayoutProfiles}=await import('../../src/services/flyers/flyerProfileStore.js');
  const data=new Map([['unrelated','keep']]);
  const storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const profile=roleProfile(triplet());
  expect(rememberFlyerLayoutProfile([],profile,storage)).toEqual({profiles:[profile],persisted:true});
  expect(loadFlyerLayoutProfiles(storage)).toEqual([profile]);
  expect(data.get(key)).not.toMatch(/Fixture|1,49|149|p1-|retailer|amountCents|text/);
  data.set(key,JSON.stringify([{...profile,source:'reject'},profile]));
  expect(loadFlyerLayoutProfiles(storage)).toEqual([profile]);
  data.set(key,JSON.stringify(Array(20).fill(profile)));
  expect(loadFlyerLayoutProfiles(storage)).toHaveLength(12);
  for(const raw of ['{','a'.repeat(16001),'null']){data.set(key,raw);expect(loadFlyerLayoutProfiles(storage)).toEqual([]);}
  const blocked={getItem:()=>{throw Error('blocked');},setItem:()=>{throw Error('blocked');},removeItem:()=>{throw Error('blocked');}};
  expect(rememberFlyerLayoutProfile([],profile,blocked)).toEqual({profiles:[profile],persisted:false});
  expect(loadFlyerLayoutProfiles(blocked)).toEqual([]);
  expect(forgetFlyerLayoutProfiles(blocked)).toBe(false);
  expect(forgetFlyerLayoutProfiles(storage)).toBe(true);
  expect(data.get('unrelated')).toBe('keep');
  expect(data.has(key)).toBe(false);
});
