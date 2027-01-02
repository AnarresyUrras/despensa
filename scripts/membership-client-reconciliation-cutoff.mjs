import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok)throw new Error(label);};
const check=(result,label)=>{if(result.error)throw new Error(label+' ('+(result.error.code??'unknown')+').');return result.data;};
const denied=(result,label)=>assert(result.error?.code==='42501',label);
const id=value=>{assert(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value),'Invalid fictional ID.');return value;};
// Real Auth and PostgREST, only the explicitly marked fictional home in the
// empty loopback CI project. Nothing activates strict mode in a hosted project.
export async function testClientReconciliationBoundary({target,sql,admin,runId}){
  assert(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId)&&target.url==='http://127.0.0.1:54321'&&
    sql('select count(*) from auth.users')==='0'&&sql('select count(*) from public.households')==='0'&&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0'&&sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral client reconciliation boundary required.');
  const ids=[],errors=[],prefix='e2e-reconcile-boundary-'+randomUUID();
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

  const reconcile=(a,h,m)=>a.client.rpc(m===undefined?'reconcile_inventory_consumption':'reconcile_membership_inventory_consumption',{
    p_household_id:h,...(m===undefined?{}:{p_membership_id:m})});
  const stock=async(a,h,sid)=>check(await a.client.from('household_items').select('data').eq('household_id',h).eq('id',sid).single(),'Fixture stock').data;
  async function prepare(a,h){
    const location=check(await a.client.from('household_items').select('id,data').eq('household_id',h).eq('kind','location'),'Fixture locations').find(r=>r.data.type==='cabinet').id;
    const created=check(await a.client.rpc('create_normalized_manual_stock',{p_household_id:h,p_operation_id:randomUUID(),p_payload:{name:'Fictional scheduled food',ean:'',
      locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'cans',packSize:400,packUnit:'g',closed:7,opened:0,
      openedRemaining:null,remainingEstimated:false,min:1,expiry:''}}),'Create fictional scheduled stock');
    const sid=created.stockId;
    assert(typeof sid==='string'&&/^stock-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(sid),'Invalid fictional stock ID.');
    sql("begin; insert into public.household_storage_v2_transactions values ('"+h+"',pg_current_xact_id()); insert into public.inventory_consumption_rules(household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences) values ('"+h+"','"+sid+"',(statement_timestamp() at time zone 'Europe/Berlin')::date-2,2,1,'day',3,'cans',true,true,0); set constraints all immediate; delete from public.household_storage_v2_transactions where household_id='"+h+"'; commit");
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
    denied(await reconcile(owner,h),'Direct reconciliation accepted');
    denied(await reconcile(owner,h,om),'Wrong membership accepted');
    denied(await reconcile(outsider,h,m),'Outsider accepted');
    assert((await owner.client.rpc('run_daily_inventory_consumption')).error,'Owner scheduler exposed to API');
    assert((await owner.client.rpc('_process_inventory_consumption_and_restock',{hid:h,sid,as_of:sql("select (statement_timestamp() at time zone 'Europe/Berlin')::date::text")})).error,'Worker exposed to API');
    assert((await stock(owner,h,sid)).closed===7,'Denied reconciliation changed stock');
    const result=check(await reconcile(owner,h,m),'Scoped reconciliation');
    assert(result.length===1&&result[0].stockId===sid&&result[0].consumed===4&&(await stock(owner,h,sid)).closed===3,'Scoped deduction failed.');
    assert(check(await reconcile(owner,h,m),'Repeat reconciliation')[0].consumed===0&&(await stock(owner,h,sid)).closed===3,'Repeated deduction.');
    sql("begin; insert into squiroo_mutation.membership_retirements values ('"+h+"','"+peer.id+"','"+pm+"',clock_timestamp()); delete from public.household_members where household_id='"+h+"' and user_id='"+peer.id+"' and membership_id='"+pm+"'; commit");
    const fresh=await signIn(peer);
    check(await fresh.client.rpc('join_household',{invite_code:invite}),'Fresh peer rejoin');
    const freshMid=mid(h,fresh);assert(freshMid!==pm,'Retired membership reused.');
    denied(await reconcile(peer,h,freshMid),'Old bearer accepted');
    denied(await reconcile(fresh,h,pm),'Fresh bearer adopted retired membership');
    denied(await reconcile(fresh,h),'Fresh direct client accepted');
    assert(check(await reconcile(fresh,h,freshMid),'Fresh scoped reconciliation')[0].consumed===0,'Fresh scoped failed');
    assert(check(await reconcile(owner,other),'Unmarked direct reconciliation')[0].consumed===4&&(await stock(owner,other,otherSid)).closed===3,'Unmarked compatibility failed.');
    assert((await owner.client.schema('squiroo_mutation').rpc('reconcile_consumption_internal',{p_household_id:h,p_scoped:true})).error,'Private core exposed.');
  }catch(error){errors.push(error);}
  finally{
    for(const actor of ids.reverse()){
      try{check(await admin.auth.admin.deleteUser(actor),'Delete fictional account');}
      catch(error){errors.push(error);}
    }
  }
  if(errors.length)throw new AggregateError(errors,'Membership strict client reconciliation boundary failed.');
}
