import { act,renderHook,waitFor,fireEvent } from '@testing-library/react';
import { test,expect,vi } from 'vitest';
import { useActivePromotions } from '../../src/features/catalog/useActivePromotions.js';

const row = { id:'00000000-0000-4000-8000-000000000001',revision:1,product_id:'p1',data:{
  productId:'p1',shop:'Fixture market',source:'Fictional flyer',date:'2026-03-29',validFrom:'2026-03-29',
  validUntil:'2026-04-04',size:500,unit:'g',amountCents:100,active:true
}};
test('confirmed scope only, revision-safe save, unavailable reads hide prior records',async()=>{
  let failed=false;
  let stored=[row];
  const eq=vi.fn((key,home)=>{
    expect(key).toBe('household_id');
    let after=null;
    const chain={ gt:(_key,id)=>{after=id;return chain;},order:()=>chain,limit:async()=>failed?{error:{code:'test-error'}}:
      {data:home==='home-a'&&!after?stored:[]} };
    return chain;
  });
  const rpc=vi.fn(async(_name,args)=>{
    stored=[{...row,revision:args.p_expected_revision+1,data:args.p_data}];return {data:stored[0].revision};
  });
  const client={from:vi.fn(()=>({select:()=>({eq})})),rpc};
  const {result,rerender}=renderHook(({home,uid})=>useActivePromotions(client,home,uid,true),{initialProps:{home:'home-a',uid:'a'}});
  await waitFor(()=>expect(result.current.ready).toBe(true));
  expect(result.current.items).toMatchObject([{id:row.id,revision:1,shop:'Fixture market'}]);
  await act(async()=>expect(await result.current.save({...result.current.items[0],amountCents:90})).toBe(true));
  expect(rpc).toHaveBeenCalledWith('save_active_promotion',{p_household_id:'home-a',p_id:row.id,p_expected_revision:1,p_data:{...row.data,amountCents:90}});
  expect(result.current.items[0]).toMatchObject({revision:2,amountCents:90});
  rerender({home:'home-b',uid:'b'});
  expect(result.current.items).toEqual([]);
  await waitFor(()=>expect(result.current.ready).toBe(true));
  expect(result.current.items).toEqual([]);
  rerender({home:'home-a',uid:'a'});
  await waitFor(()=>expect(result.current.items).toHaveLength(1));
  failed=true;
  fireEvent.focus(window);
  await waitFor(()=>expect(result.current.ready).toBe(false));
  expect(result.current.items).toEqual([]);
  await act(async()=>expect(await result.current.save({...row.data,id:row.id,revision:2})).toBe(false));
  expect(rpc).toHaveBeenCalledTimes(1);
});
