import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok) throw new Error(label);};
const check=(r,label)=>{if(r.error) throw new Error(label+' ('+(r.error.code??r.error.status??'unknown')+').');return r.data;};
const denied=(r,label)=>assert(r.error?.code==='42501',label);
const id=v=>{assert(typeof v==='string' && /^[a-f0-9-]{36}$/u.test(v),'Invalid synthetic ID.');return v;};
const add='add_normalized_manual_shopping_item',edit='edit_normalized_manual_shopping_item',
  toggle='set_normalized_manual_shopping_checked',remove='delete_normalized_manual_shopping_item',
  clear='clear_normalized_completed_shopping_items';

/** Actual additive migration, real Auth and PostgREST; only the ephemeral
 * runner inserts the synthetic strict flag. No test-only RPC is required. */
export async function testManualShoppingBoundary({target,sql,admin,runId}) {
  assert(process.env.CI==='true' && process.env.GITHUB_ACTIONS==='true' &&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId) && target.url==='http://127.0.0.1:54321' &&
    sql('select count(*) from auth.users')==='0' && sql('select count(*) from public.households')==='0' &&
    sql('select count(*) from squiroo_mutation.strict_manual_shopping_homes')==='0',
    'Empty ephemeral manual shopping boundary required.');
  const ids=[], failures=[], prefix='e2e-shopping-boundary-'+randomUUID();
  async function account(suffix) {
    const email=prefix+'-'+suffix+'@example.com', password='E2e!'+randomUUID();
    const {user}=check(await admin.auth.admin.createUser({email,password,email_confirm:true}),'Create fictional user');
    const a={id:id(user.id),client:createClient(target.url,target.publishable,options)}; ids.push(a.id);
    assert(check(await a.client.auth.signInWithPassword({email,password}),'Fixture login').user.id===a.id,'Fixture actor mismatch.');
    return a;
  }
  const home=async(a,suffix)=>id(check(await a.client.rpc('create_normalized_household',{household_name:prefix+'-'+suffix}),'Create fictional home'));
  const mid=(h,a)=>id(sql("select membership_id from public.household_members where household_id='"+h+"' and user_id='"+a.id+"'"));
  const legacy=(a,h,workflow,op,payload)=>a.client.rpc(workflow,{p_household_id:h,p_operation_id:op,p_payload:payload});
  const scoped=(a,h,m,workflow,op,payload)=>a.client.rpc('run_membership_inventory_workflow',{
    p_household_id:h,p_membership_id:m,p_workflow:workflow,p_operation_id:op,p_payload:payload});
  const markers=()=>sql('select count(*) from squiroo_mutation.manual_shopping_scopes');
  const opCount=h=>Number(sql("select count(*) from public.inventory_operations where household_id='"+h+"'"));
  const boundCount=op=>sql("select count(*) from squiroo_mutation.operation_memberships where operation_id='"+op+"'");
  const row=async(a,h,shoppingId)=>check(await a.client.from('household_items').select('data').eq('household_id',h).eq('id',shoppingId).single(),'Read fixture row').data;
  try {
    const owner=await account('owner'),peer=await account('peer'),otherOwner=await account('other-owner');
    const h=await home(owner,'strict'),other=await home(otherOwner,'legacy');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    const otherInvite=check(await otherOwner.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join strict fixture');
    check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join legacy fixture');
    const m=mid(h,owner),pm=mid(h,peer),otherMid=mid(other,owner);
    const oldOp=randomUUID(),oldPayload={name:'Prior fictional item'};
    const previous=check(await legacy(owner,h,add,oldOp,oldPayload),'Legacy before flag');
    assert(previous.replayed===false,'Unexpected old replay.');
    // Setting this flag is allowed here solely because these are verified
    // fictional households in the disposable stack, never hosted data.
    sql("insert into squiroo_mutation.strict_manual_shopping_homes values ('"+h+"')");
    denied(await legacy(owner,h,add,oldOp,oldPayload),'Old receipt leaked at cutoff.');
    denied(await scoped(owner,h,m,add,oldOp,oldPayload),'Legacy receipt adopted.');
    denied(await scoped(owner,h,pm,add,randomUUID(),{name:'Foreign instance'}),'Other membership accepted.');
    denied(await scoped(owner,h,otherMid,add,randomUUID(),{name:'Other household'}),'Cross-household membership accepted.');
    const invalidOp=randomUUID();
    assert((await scoped(owner,h,m,add,invalidOp,{name:''})).error?.code==='22023','Original validation was bypassed.');
    assert(markers()==='0' && boundCount(invalidOp)==='0' && opCount(h)===1,'Invalid call left data or binding.');
    const operations=[];
    async function apply(workflow,payload) {
      const op=randomUUID(),before=opCount(h);
      denied(await legacy(owner,h,workflow,op,payload),'Direct new '+workflow+' allowed.');
      const receipt=check(await scoped(owner,h,m,workflow,op,payload),'Scoped '+workflow);
      assert(receipt.action===workflow && receipt.replayed===false,'Invalid scoped receipt for '+workflow);
      assert(opCount(h)===before+1 && markers()==='0' && boundCount(op)==='1','Scope did not close or operation was not bound.');
      const replay=check(await scoped(owner,h,m,workflow,op,payload),'Scoped replay '+workflow);
      assert(replay.replayed===true && opCount(h)===before+1 && markers()==='0','Duplicate scoped operation.');
      denied(await legacy(owner,h,workflow,op,payload),'Legacy replay leaked '+workflow);
      denied(await scoped(peer,h,pm,workflow,op,payload),'Peer adopted completed operation '+workflow);
      operations.push({workflow,op,payload});
      return receipt;
    }
    const first=await apply(add,{name:'Fictional edit and clear'});
    let item=await row(owner,h,first.shoppingId);
    await apply(edit,{id:item.id,expected:item,name:'Fictional edited',qty:3});
    item=await row(owner,h,item.id);
    assert(item.qty===3 && item.name==='Fictional edited','Scoped edit changed wrong data.');
    await apply(toggle,{id:item.id,expected:item,checked:true});
    item=await row(owner,h,item.id); assert(item.done===true,'Scoped checkbox failed.');
    assert((await apply(clear,{items:[item]})).deletedCount===1,'Scoped cleanup count wrong.');
    const second=await apply(add,{name:'Fictional deletion'});
    item=await row(owner,h,second.shoppingId);
    assert((await apply(remove,{id:item.id,expected:item})).deleted===true,'Scoped delete failed.');
    assert(opCount(h)===1+operations.length,'Unexpected receipt count.');
    assert(sql("select count(*) from public.household_items where household_id='"+h+"' and kind='shopping'")==='1',
      'Scoped shopping lifecycle left unexpected items.');
    // A prior committed scope is useless even if an attacker later reuses
    // an operation and workflow. The previous representative test proves
    // the same physical PostgREST backend is reused.
    const {workflow,op,payload}=operations[0];
    sql("insert into squiroo_mutation.manual_shopping_scopes values ('"+h+"',pg_current_xact_id(),'"+owner.id+"','"+m+"','"+op+"','"+workflow+"')");
    denied(await legacy(owner,h,workflow,op,payload),'Stale committed marker allowed receipt.');
    sql("delete from squiroo_mutation.manual_shopping_scopes where household_id='"+h+"'");
    assert((await owner.client.schema('squiroo_mutation').from('manual_shopping_scopes').select('*')).error,'Private scope table exposed.');
    assert((await owner.client.schema('squiroo_mutation').rpc('run_manual_shopping_scope',{hid:h,mid:m,op,workflow_name:workflow,payload})).error,
      'Private helper exposed via Data API.');
    // Both old and scoped clients continue to work in another home.
    check(await legacy(owner,other,add,randomUUID(),{name:'Legacy other home'}),'Legacy other home');
    check(await scoped(owner,other,otherMid,add,randomUUID(),{name:'Scoped other home'}),'Scoped other home');
    assert(opCount(other)===2 && markers()==='0','Other home isolation failed.');
    // No implicit universal cutover: the private flag only gates the five
    // reviewed shopping paths; the rest of the migration is intentionally inert.
  } catch(error){failures.push(error);}
  finally{
    for(const a of ids.reverse()){
      try {check(await admin.auth.admin.deleteUser(a),'Delete fictional account');}
      catch(error){failures.push(error);}
    }
  }
  if(failures.length)throw new AggregateError(failures,'Membership manual shopping boundary failed.');
}
