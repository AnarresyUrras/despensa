import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok)throw new Error(label);};
const check=(result,label)=>{if(result.error)throw new Error(label+' ('+(result.error.code??'unknown')+').');return result.data;};
const denied=(result,label)=>assert(result.error?.code==='42501',label);
const id=value=>{assert(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value),'Invalid fictional ID.');return value;};
const register='register_normalized_purchase',cart='confirm_normalized_recipe_purchase',correction='correct_normalized_purchase_packages',voidExpense='void_normalized_expense';
const routes=[register,cart,correction,voidExpense];

// Real Auth and PostgREST, only the explicitly marked fictional home in the
// empty loopback CI project. Nothing activates strict mode in a hosted project.
export async function testPurchaseBoundary({target,sql,admin,runId}){
  assert(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId)&&target.url==='http://127.0.0.1:54321'&&
    sql('select count(*) from auth.users')==='0'&&sql('select count(*) from public.households')==='0'&&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0'&&sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral purchase boundary required.');
  const ids=[],errors=[],prefix='e2e-purchase-boundary-'+randomUUID();
  async function signIn(actor){
    const client=createClient(target.url,target.publishable,options);
    assert(check(await client.auth.signInWithPassword({email:actor.email,password:actor.password}),'Fixture login').user.id===actor.id,'Actor mismatch.');
    return {...actor,client};
  }
  async function account(suffix){
    const email=prefix+'-'+suffix+'@example.com',password='E2e!'+randomUUID();
    const {user}=check(await admin.auth.admin.createUser({email,password,email_confirm:true}),'Create fictional user');
    ids.push(id(user.id));return signIn({id:user.id,email,password});
  }
  const home=async(a,suffix)=>id(check(await a.client.rpc('create_normalized_household',{household_name:prefix+'-'+suffix}),'Create fictional home'));
  const mid=(h,a)=>id(sql("select membership_id from public.household_members where household_id='"+h+"' and user_id='"+a.id+"'"));
  const direct=(a,h,workflow,op,payload)=>a.client.rpc(workflow,{p_household_id:h,p_operation_id:op,[workflow===register?'p_purchase':'p_payload']:payload});
  const scoped=(a,h,m,workflow,op,payload)=>a.client.rpc('run_membership_inventory_workflow',{
    p_household_id:h,p_membership_id:m,p_workflow:workflow,p_operation_id:op,p_payload:payload});
  const markers=()=>sql('select count(*) from squiroo_mutation.stock_scopes');
  const opCount=h=>Number(sql("select count(*) from public.inventory_operations where household_id='"+h+"'"));
  const boundCount=op=>sql("select count(*) from squiroo_mutation.operation_memberships where operation_id='"+id(op)+"'");
  const rows=async(a,h,kind)=>check(await a.client.from('household_items').select('data').eq('household_id',h).eq('kind',kind).order('id'),'Read fixture kind').map(row=>row.data);
  const row=async(a,h,item)=>check(await a.client.from('household_items').select('data').eq('household_id',h).eq('id',item).single(),'Read fixture row').data;

  const stock=async(a,h,p)=> (await rows(a,h,'stock')).find(r=>r.productId===p);
  async function prepare(a,h){
    const loc=(await rows(a,h,'location')).find(r=>r.type==='cabinet').id;
    const productId='product-'+randomUUID(),retailerId='retailer-'+randomUUID();
    const legacy={id:randomUUID(),date:'2026-12-18',store:'Fixture market',retailerId,createRetailer:true,currency:'EUR',
      totalCents:396,couponCents:0,newProducts:[{id:productId,name:'Fixture beans',categoryId:null,ean:'',stockUnit:'cans'}],
      lines:[{id:'row-1',description:'Fixture beans',productId,locationId:loc,packageCount:4,packSize:400,packUnit:'g',amountCents:396,onOffer:false}]};
    const op=randomUUID();
    check(await direct(a,h,register,op,legacy),'Prepare unmarked purchase');
    const sid=(await stock(a,h,productId)).id,shoppingId='physical-manual:["beans","g"]';
    check(await direct(a,h,'add_normalized_recipe_shortages',randomUUID(),{entries:[{id:shoppingId,name:'Beans',qty:2000,unit:'g',expected:null}]}),'Prepare cart');
    return {legacy,op,sid,productId,retailerId,loc,shoppingId};
  }
  function purchase(f,date){
    const {newProducts,...payload}=f.legacy;
    assert(newProducts?.length===1,'Missing fixture product');
    return {...payload,id:randomUUID(),date,createRetailer:false};
  }
  async function correctionPayload(a,h,f,purchaseId){
    return {productId:f.productId,purchases:[{expected:await row(a,h,purchaseId),changes:[{id:'row-1',packSize:500,packUnit:'g'}]}]};
  }
  async function cartPayload(a,h,f){
    return {shopping:await row(a,h,f.shoppingId),
      target:{stockId:f.sid,productId:f.productId,locationId:f.loc,stockUnit:'cans',packSize:400,packUnit:'g'},packages:1};
  }
  async function voidPayload(a,h,purchaseId){return {id:purchaseId,expected:await row(a,h,purchaseId),stockAdjustments:[]};}
  try{
    const owner=await account('owner'),peer=await account('peer'),outsider=await account('outsider');
    const h=await home(owner,'strict'),other=await home(outsider,'unmarked');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    const otherInvite=check(await outsider.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join strict fixture');
    check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join unrelated fixture');
    const m=mid(h,owner),pm=mid(h,peer),om=mid(other,owner);
    const f=await prepare(owner,h),g=await prepare(owner,other);
    const beforeCutoff=opCount(h);
    sql("insert into squiroo_mutation.strict_stock_homes values ('"+h+"')");
    denied(await direct(owner,h,register,f.op,f.legacy),'Unscoped receipt replay accepted');
    denied(await scoped(owner,h,m,register,f.op,f.legacy),'Unscoped receipt adopted');
    assert(boundCount(f.op)==='0'&&opCount(h)===beforeCutoff,'Legacy operation was bound.');
    const operations=[];
    async function apply(a,member,workflow,payload){
      const op=workflow===register&&payload.invoice?payload.id:randomUUID(),before=opCount(h);
      denied(await direct(a,h,workflow,op,payload),'Fresh direct route accepted '+workflow);
      denied(await scoped(a,h,randomUUID(),workflow,op,payload),'Wrong membership accepted '+workflow);
      assert(boundCount(op)==='0'&&opCount(h)===before,'Direct denial wrote receipt.');
      const receipt=check(await scoped(a,h,member,workflow,op,payload),'Scoped '+workflow);
      assert((workflow===register?receipt.purchase.id===payload.id:receipt.action===workflow&&receipt.replayed===false)&&
        boundCount(op)==='1'&&markers()==='0','Invalid scoped receipt.');
      const replay=check(await scoped(a,h,member,workflow,op,payload),'Scoped replay '+workflow);
      assert(isDeepStrictEqual(replay,workflow===register?receipt:{...receipt,replayed:true})&&opCount(h)===before+1,'Duplicate scoped write.');
      denied(await direct(a,h,workflow,op,payload),'Direct receipt replay accepted '+workflow);
      operations.push({workflow,op,payload}); return receipt;
    }
    async function validActions(a,member,date){
      const prior=await stock(a,h,f.productId),p=purchase(f,date);
      if(date==='2026-12-20'){
        p.id=p.id.slice(0,14)+'5'+p.id.slice(15);
        p.invoice={source:'rewe-delivery',bonusCents:100,cardCents:296};
      }
      await apply(a,member,register,p);
      const original=await row(a,h,p.id),registeredStock=await stock(a,h,f.productId);
      assert(registeredStock.closed===prior.closed+4&&original.totalCents===396&&isDeepStrictEqual(original.invoice,p.invoice),'Incorrect registered stock/payment.');
      const cp=await correctionPayload(a,h,f,p.id);
      await apply(a,member,correction,cp);
      const corrected=await row(a,h,p.id);
      assert(isDeepStrictEqual(corrected,{...original,lines:[{...original.lines[0],packSize:500}]})&&
        isDeepStrictEqual(await stock(a,h,f.productId),registeredStock),'Correction changed paid amount or stock.');
      const bad=randomUUID(),before=opCount(h);
      assert((await scoped(a,h,member,correction,bad,cp)).error?.code==='PT409','Stale correction accepted.');
      assert(boundCount(bad)==='0'&&markers()==='0'&&opCount(h)===before,'Stale correction wrote receipt.');
      const cartRequest=await cartPayload(a,h,f);
      const cartReceipt=await apply(a,member,cart,cartRequest);
      const postCart=await stock(a,h,f.productId);
      assert(postCart.closed===registeredStock.closed+1&&cartReceipt.remainingQuantity===cartRequest.shopping.qty-400,'Incorrect cart stock or remaining quantity.');
      await apply(a,member,voidExpense,await voidPayload(a,h,p.id));
      assert(isDeepStrictEqual(await stock(a,h,f.productId),postCart)&&isDeepStrictEqual(await row(a,h,p.id),corrected)&&
        sql("select count(*) from public.normalized_expense_voids where household_id='"+h+"' and purchase_id='"+id(p.id)+"'")==='1',
        'Accounting-only void changed original records.');
    }
    await validActions(owner,m,'2026-12-19');
    for(const {workflow,op,payload} of operations){
      denied(await scoped(peer,h,pm,workflow,op,payload),'Peer adopted another member operation.');
      denied(await scoped(outsider,h,om,workflow,randomUUID(),payload),'Outsider wrote fixture.');
    }
    // Retire only synthetic peer; a fresh sign-in changes membership generation.
    sql("begin; insert into squiroo_mutation.membership_retirements values ('"+h+"','"+peer.id+"','"+pm+"',clock_timestamp()); delete from public.household_members where household_id='"+h+"' and user_id='"+peer.id+"' and membership_id='"+pm+"'; commit");
    const fresh=await signIn(peer);
    check(await fresh.client.rpc('join_household',{invite_code:invite}),'Fresh peer rejoin');
    const freshMid=mid(h,fresh);assert(freshMid!==pm,'Retired membership reused.');
    for(const workflow of routes){
      const payload=operations.find(v=>v.workflow===workflow).payload,op=randomUUID(),before=opCount(h);
      denied(await direct(peer,h,workflow,op,payload),'Old bearer used direct route.');
      denied(await scoped(peer,h,freshMid,workflow,op,payload),'Old bearer adopted fresh membership.');
      denied(await scoped(fresh,h,pm,workflow,op,payload),'Fresh bearer adopted retired membership.');
      assert(boundCount(op)==='0'&&opCount(h)===before,'Denied retired call wrote receipt.');
    }
    await validActions(fresh,freshMid,'2026-12-20');
    const otherPurchase=purchase(g,'2026-12-19');
    check(await direct(owner,other,register,randomUUID(),otherPurchase),'Unmarked direct purchase');
    check(await scoped(owner,other,om,correction,randomUUID(),await correctionPayload(owner,other,g,otherPurchase.id)),'Unmarked scoped correction');
    check(await direct(owner,other,cart,randomUUID(),await cartPayload(owner,other,g)),'Unmarked direct cart purchase');
    check(await scoped(owner,other,om,voidExpense,randomUUID(),await voidPayload(owner,other,otherPurchase.id)),'Unmarked scoped void');
    assert(markers()==='0','Scope marker persisted.');
    assert((await owner.client.schema('squiroo_mutation').from('stock_scopes').select('*')).error,'Private scope registry exposed.');
  }catch(error){errors.push(error);}
  finally{
    for(const actor of ids.reverse()){
      try{check(await admin.auth.admin.deleteUser(actor),'Delete fictional account');}
      catch(error){errors.push(error);}
    }
  }
  if(errors.length)throw new AggregateError(errors,'Membership strict purchase boundary failed.');
}
