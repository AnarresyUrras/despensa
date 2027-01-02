import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok)throw new Error(label);};
const check=(result,label)=>{if(result.error)throw new Error(label+' ('+(result.error.code??'unknown')+').');return result.data;};
const denied=(result,label)=>assert(result.error?.code==='42501',label);
const id=value=>{assert(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value),'Invalid fictional ID.');return value;};
// Real Auth and PostgREST, only the explicitly marked fictional home in the
// empty loopback CI project. Nothing activates strict mode in a hosted project.
export async function testConsumptionRuleBoundary({target,sql,admin,runId}){
  assert(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId)&&target.url==='http://127.0.0.1:54321'&&
    sql('select count(*) from auth.users')==='0'&&sql('select count(*) from public.households')==='0'&&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0'&&sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral consumption rule boundary required.');
  const ids=[],errors=[],prefix='e2e-rule-boundary-'+randomUUID();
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

  const save=(a,h,m,sid,rev,rule,unit='cans')=>a.client.rpc(m===undefined?'save_inventory_consumption_rule_checked':'membership_save_inventory_consumption_rule_checked',{
    p_household_id:h,...(m===undefined?{}:{p_membership_id:m}),p_stock_id:sid,p_expected_unit:unit,p_expected_revision:rev,p_rule:rule});
  const unchecked=(a,h,sid,rev,rule)=>a.client.rpc('save_inventory_consumption_rule',{p_household_id:h,p_stock_id:sid,p_expected_revision:rev,p_rule:rule});
  const remove=(a,h,m,sid,rev)=>a.client.rpc(m===undefined?'delete_inventory_consumption_rule':'membership_delete_inventory_consumption_rule',{
    p_household_id:h,...(m===undefined?{}:{p_membership_id:m}),p_stock_id:sid,p_expected_revision:rev});
  const wrong=(result,label)=>assert(result.error?.code==='22023',label);
  const ruleRow=async(a,h,sid)=>check(await a.client.from('inventory_consumption_rules').select('*').eq('household_id',h).eq('stock_id',sid).maybeSingle(),'Fixture rule');
  const stock=async(a,h,sid)=>check(await a.client.from('household_items').select('data').eq('household_id',h).eq('id',sid).single(),'Fixture stock').data;
  async function prepare(a,h){
    const location=check(await a.client.from('household_items').select('id,data').eq('household_id',h).eq('kind','location'),'Fixture locations').find(r=>r.data.type==='cabinet').id;
    const created=check(await a.client.rpc('create_normalized_manual_stock',{p_household_id:h,p_operation_id:randomUUID(),p_payload:{name:'Fictional scheduled food',ean:'',
      locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'cans',packSize:400,packUnit:'g',closed:7,opened:0,
      openedRemaining:null,remainingEstimated:false,min:1,expiry:''}}),'Create fictional scheduled stock');
    const sid=created.stockId;
    assert(typeof sid==='string'&&/^stock-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(sid),'Invalid fictional stock ID.');
    return sid;
  }
  try{
    const owner=await account('owner'),peer=await account('peer'),outsider=await account('outsider');
    const h=await home(owner,'strict'),other=await home(outsider,'unmarked');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join strict fixture');
    const otherInvite=check(await outsider.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join unrelated fixture');
    const m=mid(h,owner),pm=mid(h,peer),om=mid(other,owner);
    const sid=await prepare(owner,h),otherSid=await prepare(owner,other);
    sql("insert into squiroo_mutation.strict_stock_homes values ('"+h+"')");
    const date=sql("select ((statement_timestamp() at time zone 'Europe/Berlin')::date-2)::text");
    const rule={startDate:date,quantity:2,interval:1,intervalUnit:'day',minimumStock:3,enabled:true,notificationsEnabled:false};
    denied(await unchecked(owner,h,sid,null,rule),'Direct unchecked save accepted');
    denied(await save(owner,h,undefined,sid,null,rule),'Direct checked save accepted');
    denied(await remove(owner,h,undefined,sid,randomUUID()),'Direct missing-rule delete accepted');
    denied(await save(owner,h,om,sid,null,rule),'Wrong membership accepted');
    denied(await save(outsider,h,m,sid,null,rule),'Outsider save accepted');
    wrong(await save(owner,h,m,sid,null,rule,'packages'),'Wrong unit accepted');
    assert(await ruleRow(owner,h,sid)===null,'Denied write made a rule');
    let persisted=check(await save(owner,h,m,sid,null,rule),'Scoped save');
    assert(persisted.stock_unit==='cans'&&persisted.processed_occurrences===2,'Incorrect scoped baseline');
    const rev=id(persisted.revision);
    denied(await remove(owner,h,undefined,sid,rev),'Direct existing-rule delete accepted');
    denied(await unchecked(owner,h,sid,rev,rule),'Direct existing-rule save accepted');
    denied(await save(owner,h,undefined,sid,rev,rule),'Direct checked existing-rule save accepted');
    // Due cursor belongs only to the explicitly fictional marked fixture.
    sql("begin; insert into public.household_storage_v2_transactions values ('"+h+"',pg_current_xact_id()); update public.inventory_consumption_rules set processed_occurrences=1 where household_id='"+h+"' and stock_id='"+sid+"'; set constraints all immediate; delete from public.household_storage_v2_transactions where household_id='"+h+"'; commit");
    wrong(await save(owner,h,m,sid,randomUUID(),rule),'Stale revision accepted');
    wrong(await remove(owner,h,m,sid,randomUUID()),'Stale delete accepted');
    assert((await stock(owner,h,sid)).closed===7,'Denied revision deducted stock');
    persisted=check(await save(peer,h,pm,sid,rev,{...rule,minimumStock:4}),'Peer scoped edit');
    assert(persisted.minimum_stock===4&&persisted.processed_occurrences===2&&(await stock(owner,h,sid)).closed===5,'Settled amount or threshold incorrect');
    const edited=id(persisted.revision);assert(edited!==rev,'Changed rule did not revise');
    const same=check(await save(owner,h,m,sid,edited,{...rule,minimumStock:4}),'Idempotent save');
    assert(same.revision===edited&&(await stock(owner,h,sid)).closed===5,'Idempotent save deducted again');
    sql("begin; insert into squiroo_mutation.membership_retirements values ('"+h+"','"+peer.id+"','"+pm+"',clock_timestamp()); delete from public.household_members where household_id='"+h+"' and user_id='"+peer.id+"' and membership_id='"+pm+"'; commit");
    const fresh=await signIn(peer);
    check(await fresh.client.rpc('join_household',{invite_code:invite}),'Fresh peer rejoin');
    const freshMid=mid(h,fresh);assert(freshMid!==pm,'Retired membership reused.');
    denied(await save(peer,h,freshMid,sid,edited,rule),'Old bearer saved');
    denied(await remove(peer,h,freshMid,sid,edited),'Old bearer deleted');
    denied(await save(fresh,h,pm,sid,edited,rule),'Fresh bearer adopted retired membership');
    denied(await remove(fresh,h,pm,sid,edited),'Fresh bearer deleted with retired membership');
    denied(await save(fresh,h,undefined,sid,edited,rule),'Fresh direct client saved');
    denied(await remove(fresh,h,undefined,sid,edited),'Fresh direct client deleted');
    assert((await ruleRow(owner,h,sid)).revision===edited,'Denied retire/rejoin requests changed rule');
    assert(check(await remove(fresh,h,freshMid,sid,edited),'Fresh scoped delete')===true,'Fresh delete failed');
    denied(await remove(peer,h,freshMid,sid,edited),'Old bearer accepted as idempotent delete');
    assert(check(await remove(fresh,h,freshMid,sid,edited),'Fresh repeat delete')===true,'Fresh delete replay failed');
    assert(await ruleRow(owner,h,sid)===null&&(await stock(owner,h,sid)).closed===5,'Scoped deletion/replay changed stock');
    const old=check(await unchecked(owner,other,otherSid,null,rule),'Unmarked direct unchecked');
    assert(check(await remove(owner,other,undefined,otherSid,id(old.revision)),'Unmarked direct delete')===true,'Unmarked delete failed');
    assert((await owner.client.schema('squiroo_mutation').rpc('save_consumption_rule_internal',{p_household_id:h,p_stock_id:sid,p_expected_revision:null,p_rule:rule,p_scoped:true})).error,'Private unchecked core exposed');
    assert((await owner.client.schema('squiroo_mutation').rpc('save_consumption_rule_checked_internal',{p_household_id:h,p_stock_id:sid,p_expected_unit:'cans',p_expected_revision:null,p_rule:rule,p_scoped:true})).error,'Private checked core exposed');
    assert((await owner.client.schema('squiroo_mutation').rpc('delete_consumption_rule_internal',{p_household_id:h,p_stock_id:sid,p_expected_revision:edited,p_scoped:true})).error,'Private delete core exposed');
  }catch(error){errors.push(error);}
  finally{
    for(const actor of ids.reverse()){
      try{check(await admin.auth.admin.deleteUser(actor),'Delete fictional account');}
      catch(error){errors.push(error);}
    }
  }
  if(errors.length)throw new AggregateError(errors,'Membership strict consumption rule boundary failed.');
}
