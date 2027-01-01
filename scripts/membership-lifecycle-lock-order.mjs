import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok) throw new Error(label);};
const check=(r,label)=>{if(r.error) throw new Error(label+' ('+(r.error.code??r.error.status??'unknown')+').');return r.data;};
const id=v=>{assert(typeof v==='string' && /^[a-f0-9-]{36}$/u.test(v),'Invalid synthetic ID.');return v;};

/** Real disposable Postgres concurrency, with a genuine Auth/PostgREST
 * transfer on the retire-first path and an actual scoped SQL transfer
 * transaction on the transfer-first path. The synthetic retirement is
 * private fixture SQL, not a new exposed lifecycle endpoint. */
export async function testLifecycleLockOrder({target,sql,admin,runId,pgEnv}) {
  assert(process.env.CI==='true' && process.env.GITHUB_ACTIONS==='true' &&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId) && target.url==='http://127.0.0.1:54321' &&
    pgEnv?.PGHOST==='127.0.0.1' && pgEnv?.PGPORT==='54322' &&
    sql('select count(*) from auth.users')==='0' && sql('select count(*) from public.households')==='0',
    'Empty local lifecycle stack required.');
  const ids=[],tasks=[],failures=[],prefix='e2e-lifecycle-order-'+randomUUID();
  let apiPending=null;
  async function account(suffix){
    const email=prefix+'-'+suffix+'@example.com',password='E2e!'+randomUUID();
    const {user}=check(await admin.auth.admin.createUser({email,password,email_confirm:true}),'Create fictional user');
    const a={id:id(user.id),client:createClient(target.url,target.publishable,options)};ids.push(a.id);
    assert(check(await a.client.auth.signInWithPassword({email,password}),'Fixture login').user.id===a.id,'Fixture actor mismatch.');
    return a;
  }
  function transaction(statement,label){
    // No psql result values, credentials or provider error body are logged.
    const child=spawn('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c',statement],{env:pgEnv,stdio:'ignore'});
    const done=new Promise(resolve=>{
      child.once('error',()=>resolve(false));
      child.once('exit',code=>resolve(code===0));
    });
    tasks.push({child,done,label});
    return done;
  }
  async function waitFor(predicate,label){
    for(let i=0;i<60;i++){
      if(predicate())return;
      await delay(50);
    }
    throw new Error(label);
  }
  const byLock=n=>sql('select pg_try_advisory_lock('+n+')')==='f';
  const blocked=marker=>sql("select count(*) from pg_stat_activity where pid<>pg_backend_pid() and wait_event_type='Lock' and query like '%"+marker+"%'")!=='0';
  const begin="begin;set local statement_timeout='10s';set local deadlock_timeout='100ms';";
  try{
    const owner=await account('owner'),targetFirst=await account('target'),targetSecond=await account('second');
    const h=id(check(await owner.client.rpc('create_normalized_household',{household_name:prefix}),'Create fictional home'));
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    for(const a of [targetFirst,targetSecond])check(await a.client.rpc('join_household',{invite_code:invite}),'Join fixture');
    const mid=a=>id(sql("select membership_id from public.household_members where household_id='"+h+"' and user_id='"+a.id+"'"));
    const om=mid(owner),tm=mid(targetFirst),sm=mid(targetSecond);
    const rev=id(check(await owner.client.rpc('get_household_membership',{p_household_id:h}),'Membership').revision);
    const ret=transaction(begin+"select 1 from public.household_members where membership_id='"+tm+"' for update;"+
      "select pg_advisory_xact_lock(112203);select pg_sleep(3);"+
      "select 1 from public.households where id='"+h+"' for update;"+
      "delete from public.household_members where membership_id='"+tm+"' and role='member';commit;",'Retire-first fixture');
    await waitFor(()=>byLock(112203),'Retire-first barrier not reached.');
    apiPending=owner.client.rpc('membership_transfer_household_ownership',{
      p_household_id:h,p_membership_id:om,p_expected_revision:rev,p_target_membership_id:tm}).then(r=>r);
    await waitFor(()=>blocked('membership_transfer_household_ownership'),'Scoped transfer was not observed waiting on a real lock.');
    assert(await ret,'Retire-first transaction failed (possible deadlock).');
    const failed=await apiPending;
    apiPending=null;
    assert(failed.error?.code==='PT409','Transfer accepted retired target or failed with wrong error.');
    assert(sql("select created_by from public.households where id='"+h+"'")===owner.id,'Retire-first owner changed.');
    assert(sql("select count(*) from public.household_members where membership_id='"+tm+"'")==='0','Synthetic target not retired.');

    // In the opposite order, hold an actual successful scoped transfer
    // transaction open using SQL session claims only for this fixture.
    const trans=transaction(begin+"set local role authenticated;"+
      "select set_config('request.jwt.claim.sub','"+owner.id+"',true);"+
      "select set_config('request.jwt.claims','"+JSON.stringify({sub:owner.id})+"',true);"+
      "select public.membership_transfer_household_ownership('"+h+"','"+om+"','"+rev+"','"+sm+"');"+
      "reset role;select pg_advisory_xact_lock(112204);select pg_sleep(3);commit;",'Transfer-first fixture');
    await waitFor(()=>byLock(112204),'Transfer-first barrier not reached.');
    const second=transaction(begin+"do $lifecycle_try_retire$ declare role_after text; begin "+
      "select role into role_after from public.household_members where membership_id='"+sm+"' for update;"+
      "if role_after is distinct from 'owner' then raise exception 'Live target not owner';end if;"+
      "perform 1 from public.households where id='"+h+"' for update;"+
      "if (select created_by from public.households where id='"+h+"') is distinct from '"+targetSecond.id+"'::uuid "+
      "then raise exception 'Owner FK inconsistent';end if;end $lifecycle_try_retire$;commit;",'Transfer-first recheck fixture');
    await waitFor(()=>blocked('lifecycle_try_retire'),'Target retirement was not observed waiting on a real lock.');
    assert(await trans && await second,'Transfer-first transaction/recheck failed (possible deadlock).');
    assert(sql("select created_by from public.households where id='"+h+"'")===targetSecond.id,'Owner FK not transferred.');
    assert(sql("select count(*) from public.household_members where household_id='"+h+"' and role='owner'")==='1',
      'Ownership invariant failed.');
    assert(sql("select role from public.household_members where membership_id='"+om+"'")==='member','Former owner removed.');
  }catch(error){failures.push(error);}
  finally{
    for(const t of tasks){
      if(t.child.exitCode===null && t.child.signalCode===null)t.child.kill();
      await t.done;
    }
    if(apiPending){try {await apiPending;}catch(error){failures.push(error);}}
    for(const a of ids.reverse()){
      try {check(await admin.auth.admin.deleteUser(a),'Delete fictional account');}
      catch(error){failures.push(error);}
    }
  }
  if(failures.length)throw new AggregateError(failures,'Membership lifecycle lock order failed.');
}
