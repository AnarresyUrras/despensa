import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok) throw new Error(label);};
const check=(r,label)=>{if(r.error) throw new Error(label+' ('+(r.error.code??r.error.status??'unknown')+').');return r.data;};
const denied=(r,label)=>assert(r.error?.code==='42501',label);
const id=v=>{assert(typeof v==='string' && /^[a-f0-9-]{36}$/u.test(v),'Invalid synthetic ID.');return v;};

/** Real PostgREST pool proof, never runnable against hosted or reused data. */
export async function testWorkflowCutoff({target,sql,admin,runId}) {
  assert(process.env.CI==='true' && process.env.GITHUB_ACTIONS==='true' &&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId) && target.url==='http://127.0.0.1:54321' &&
    sql('select count(*) from auth.users')==='0' && sql('select count(*) from public.households')==='0',
    'Empty ephemeral workflow cutoff required.');
  const prefix='e2e-cutoff-'+randomUUID(), ids=[], failures=[];
  async function login(a) {
    const client=createClient(target.url,target.publishable,options);
    const auth=check(await client.auth.signInWithPassword({email:a.email,password:a.password}),'Fixture login');
    assert(auth.user.id===a.id,'Fixture actor mismatch.');
    return client;
  }
  async function account(suffix) {
    const email=prefix+'-'+suffix+'@example.com', password='E2e!'+randomUUID();
    const {user}=check(await admin.auth.admin.createUser({email,password,email_confirm:true}),'Create fictional user');
    const a={email,password,id:id(user.id)}; ids.push(a.id); a.client=await login(a);return a;
  }
  async function home(c,suffix) {
    return id(check(await c.rpc('create_normalized_household',{household_name:prefix+'-'+suffix}),'Create fictional home'));
  }
  const mid=(h,a)=>id(sql("select membership_id from public.household_members where household_id='"+h+"' and user_id='"+a.id+"'"));
  const payload={name:'Fictional scoped item'};
  const legacy=(c,h,op,p=payload)=>c.rpc('add_normalized_manual_shopping_item',{p_household_id:h,p_operation_id:op,p_payload:p});
  const scoped=(c,h,m,op,p=payload)=>c.rpc('test_scoped_shopping_cutoff',{hid:h,mid:m,op,payload:p});
  const counts=h=>sql("select count(*) from public.inventory_operations where household_id='"+h+"'");
  const markerCount=()=>sql('select count(*) from squiroo_workflow_test.markers');
  try {
    const owner=await account('owner'),peer=await account('peer'),otherOwner=await account('other-owner');
    // Bootstrap intentionally disallows creating another home once an
    // account is a member. Create independently, then join the other home.
    const h=await home(owner.client,'strict'), other=await home(otherOwner.client,'legacy');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    const otherInvite=check(await otherOwner.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join fixture');
    assert(check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join other fixture')===other,'Other membership missing.');
    mid(other,owner);
    const ownerMid=mid(h,owner), peerMid=mid(h,peer), op=id(randomUUID()), oldOp=id(randomUUID());
    // Before cutoff, ordinary legacy behavior and existing data are unchanged.
    const before=check(await legacy(owner.client,h,oldOp),'Legacy before cutoff');
    assert(before.replayed===false,'Unexpected first legacy replay.');
    sql("insert into squiroo_workflow_test.strict_homes values ('"+h+"')");
    assert(check(await legacy(owner.client,other,id(randomUUID())),'Other home legacy').replayed===false,'Legacy home regressed.');
    denied(await legacy(owner.client,h,oldOp),'Cutoff leaked an existing legacy receipt.');
    denied(await legacy(owner.client,h,id(randomUUID())),'Cutoff allowed a new unscoped write.');
    denied(await scoped(owner.client,h,peerMid,op),'Foreign membership accepted.');
    denied(await scoped(owner.client,h,ownerMid,oldOp),'Scoped call adopted legacy receipt.');
    assert(counts(h)==='1' && markerCount()==='0','Denied calls changed fixture state.');

    const invalidOp=id(randomUUID());
    const invalid=await scoped(owner.client,h,ownerMid,invalidOp,{name:''});
    assert(invalid.error?.code==='22023','Original validation was bypassed.');
    assert(markerCount()==='0' && sql("select count(*) from squiroo_mutation.operation_memberships where operation_id='"+invalidOp+"'")==='0',
      'Failed business transaction left a marker or binding.');
    const first=check(await scoped(owner.client,h,ownerMid,op),'First scoped operation');
    assert(first.receipt.replayed===false && Number.isInteger(first.pid),'Scoped operation was not executed.');
    assert(markerCount()==='0' && counts(h)==='2','Scoped operation did not clean its marker.');
    // Direct public legacy RPC, including the identical completed operation.
    denied(await legacy(owner.client,h,op),'Direct retry exposed a scoped receipt.');
    denied(await legacy(peer.client,h,op),'Peer received another actor receipt.');
    const forged=createClient(target.url,target.publishable,{...options,global:{headers:{
      Authorization:'Bearer '+check(await owner.client.auth.getSession(),'Fixture session').session.access_token,
      'x-squiroo-membership-id':ownerMid,'x-squiroo-operation-id':op
    }}});
    denied(await legacy(forged,h,op),'Client header forged a workflow scope.');
    // Deliberately leave a stale private marker with a committed transaction
    // ID. It must not grant access even on the exact same pooled connection.
    sql("insert into squiroo_workflow_test.markers values ('"+h+"',pg_current_xact_id(),'"+owner.id+"','"+ownerMid+"','"+op+"','add_normalized_manual_shopping_item')");
    let reused=false;
    for(let i=0;i<40;i++) {
      const probe=check(await owner.client.rpc('test_unscoped_shopping_cutoff',{hid:h,op,payload}),'Pooled legacy probe');
      assert(probe.denied===true,'Stale marker reauthorized a legacy call.');
      if(probe.pid===first.pid){reused=true;break;}
    }
    assert(reused,'No exact backend reuse observed in bounded sequential requests.');
    sql("delete from squiroo_workflow_test.markers where household_id='"+h+"'");
    const replay=check(await scoped(owner.client,h,ownerMid,op),'Scoped retry');
    assert(replay.receipt.replayed===true && replay.receipt.shoppingId===first.receipt.shoppingId,
      'Original scoped receipt not preserved.');
    assert(counts(h)==='2' && markerCount()==='0','Retry duplicated writes or retained scope.');
    denied(await legacy(owner.client,h,op),'Legacy receipt accessible after scoped replay.');
    // No API exposure of the private marker/definition tables.
    assert((await owner.client.schema('squiroo_workflow_test').from('markers').select('*')).error,'Marker table exposed.');
    assert(sql("select count(*) from public.household_items where household_id='"+h+"' and kind='shopping'")==='2','Unexpected item count.');
  } catch(error){failures.push(error);}
  finally{
    for(const a of ids.reverse()){
      try {check(await admin.auth.admin.deleteUser(a),'Delete fictional account');}
      catch(error){failures.push(error);}
    }
  }
  if(failures.length)throw new AggregateError(failures,'Membership workflow cutoff prototype failed.');
}
