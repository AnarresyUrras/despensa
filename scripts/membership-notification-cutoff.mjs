import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok)throw new Error(label);};
const check=(result,label)=>{if(result.error)throw new Error(label+' ('+(result.error.code??'unknown')+').');return result.data;};
const denied=(result,label)=>assert(result.error?.code==='42501',label);
const id=value=>{assert(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value),'Invalid fictional ID.');return value;};
const preference='notification_preferences',state='notification_personal_state';

// Real Auth and PostgREST, only the explicitly marked fictional home in the
// empty loopback CI project. Nothing activates strict mode in a hosted project.
export async function testNotificationBoundary({target,sql,admin,runId}){
  assert(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId)&&target.url==='http://127.0.0.1:54321'&&
    sql('select count(*) from auth.users')==='0'&&sql('select count(*) from public.households')==='0'&&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0'&&sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral notification boundary required.');
  const ids=[],errors=[],prefix='e2e-notification-boundary-'+randomUUID();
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

  const prefs=(h,a,days)=>({household_id:h,user_id:a.id,expiry_days:days});
  const notice=(h,a,key,status='read')=>({household_id:h,user_id:a.id,notification_key:key,status,changed_at:new Date().toISOString(),snoozed_until:null});
  const prefArgs=(h,m,days)=>({p_household_id:h,p_membership_id:m,p_expiry_days:days,p_freezer_days:180,p_offer_days:30,
    p_expiry:true,p_freezer:true,p_low:true,p_restock:true,p_offer:true});
  const stateArgs=(h,m,v)=>({p_household_id:h,p_membership_id:m,p_notification_key:v.notification_key,p_status:v.status,
    p_changed_at:v.changed_at,p_snoozed_until:v.snoozed_until});
  const table=(a,t)=>a.client.from(t);
  const own=async(a,h,t)=>check(await table(a,t).select('*').eq('household_id',h).eq('user_id',a.id).order(t===state?'notification_key':'household_id'),'Read personal state');
  const writePrefs=(a,h,m,days)=>a.client.rpc('membership_write_notification_preferences',prefArgs(h,m,days));
  const writeState=(a,h,m,v)=>a.client.rpc('membership_write_notification_state',stateArgs(h,m,v));
  const readPrefs=(a,h,m)=>a.client.rpc('membership_read_notification_preferences',{p_household_id:h,p_membership_id:m});
  const readState=(a,h,m)=>a.client.rpc('membership_read_notification_states',{p_household_id:h,p_membership_id:m,p_after:null});
  async function noRows(result,label){assert(check(await result,label).length===0,label+' returned writable rows.');}
  try{
    const owner=await account('owner'),peer=await account('peer'),outsider=await account('outsider');
    const h=await home(owner,'strict'),other=await home(outsider,'unmarked');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    const otherInvite=check(await outsider.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join strict fixture');
    check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join unrelated fixture');
    const m=mid(h,owner),pm=mid(h,peer),om=mid(other,owner);
    check(await table(owner,preference).insert([prefs(h,owner,7),prefs(other,owner,8)]),'Unmarked direct preferences');
    check(await table(owner,state).insert([notice(h,owner,'legacy'),notice(other,owner,'unmarked')]),'Unmarked direct state');
    sql("insert into squiroo_mutation.strict_stock_homes values ('"+h+"')");
    denied(await table(owner,preference).upsert(prefs(h,owner,12)),'Direct strict preference upsert accepted');
    denied(await table(owner,state).insert(notice(h,owner,'new direct')),'Direct strict state insert accepted');
    denied(await table(owner,state).upsert(notice(h,owner,'legacy','dismissed')),'Direct strict state upsert accepted');
    await noRows(table(owner,preference).update({expiry_days:12}).eq('household_id',h).eq('user_id',owner.id).select(),'Strict direct preference update');
    await noRows(table(owner,preference).delete().eq('household_id',h).eq('user_id',owner.id).select(),'Strict direct preference delete');
    await noRows(table(owner,state).update({status:'dismissed'}).eq('household_id',h).eq('user_id',owner.id).select(),'Strict direct state update');
    await noRows(table(owner,state).delete().eq('household_id',h).eq('user_id',owner.id).select(),'Strict direct state delete');
    denied(await table(owner,state).update({household_id:h}).eq('household_id',other).eq('user_id',owner.id).eq('notification_key','unmarked').select(),'Unmarked-to-strict reassignment accepted');
    await noRows(table(owner,state).update({household_id:other}).eq('household_id',h).eq('user_id',owner.id).eq('notification_key','legacy').select(),'Strict-to-unmarked reassignment');
    assert((await own(owner,h,preference))[0].expiry_days===7&&(await own(owner,h,state))[0].status==='read','Direct strict operations changed rows or reads.');
    denied(await writePrefs(owner,h,om,9),'Wrong membership preference accepted');
    denied(await writeState(outsider,h,om,notice(h,outsider,'foreign')),'Outsider state accepted');
    async function validActions(a,member,days,key){
      assert(check(await writePrefs(a,h,member,days),'Typed preferences')===true,'Typed preferences not saved.');
      assert(check(await writeState(a,h,member,notice(h,a,key,'dismissed')),'Typed state')===true,'Typed state not saved.');
      assert(check(await readPrefs(a,h,member),'Typed preferences read')[0].expiry_days===days&&
        check(await readState(a,h,member),'Typed state read').some(r=>r.notification_key===key&&r.status==='dismissed'),'Typed read mismatch.');
      const current=await own(a,h,preference);
      assert((await writePrefs(a,h,member,1000)).error?.code==='23514','Invalid preference bypassed CHECK.');
      assert((await writeState(a,h,member,notice(h,a,key,'snoozed'))).error?.code==='23514','Invalid state bypassed CHECK.');
      assert(isDeepStrictEqual(await own(a,h,preference),current),'Rejected typed write modified row.');
    }
    await validActions(owner,m,9,'legacy');
    assert((await table(peer,preference).select('*').eq('household_id',h)).data?.length===0,'Peer read owner personal data.');
    await validActions(peer,pm,3,'peer old');
    sql("begin; insert into squiroo_mutation.membership_retirements values ('"+h+"','"+peer.id+"','"+pm+"',clock_timestamp()); delete from public.household_members where household_id='"+h+"' and user_id='"+peer.id+"' and membership_id='"+pm+"'; commit");
    const fresh=await signIn(peer);
    check(await fresh.client.rpc('join_household',{invite_code:invite}),'Fresh peer rejoin');
    const freshMid=mid(h,fresh);assert(freshMid!==pm,'Retired membership reused.');
    assert((await own(fresh,h,preference)).length===0&&(await own(fresh,h,state)).length===0,'Retired personal rows survived cascade.');
    denied(await writePrefs(peer,h,freshMid,5),'Old bearer adopted fresh membership');
    denied(await writeState(peer,h,freshMid,notice(h,peer,'old bearer')),'Old bearer wrote state');
    denied(await writePrefs(fresh,h,pm,5),'Fresh bearer adopted retired membership');
    denied(await table(fresh,state).insert(notice(h,fresh,'legacy direct')),'Fresh bearer direct write accepted');
    assert((await own(peer,h,preference)).length===0&&(await own(peer,h,state)).length===0,'Old bearer read personal state.');
    await validActions(fresh,freshMid,4,'peer fresh');
    assert((await own(owner,h,preference))[0].expiry_days===9&&(await own(owner,h,state)).length===1,'Peer changed owner data.');
    check(await table(owner,preference).upsert(prefs(other,owner,11)),'Unmarked legacy upsert');
    check(await table(owner,state).delete().eq('household_id',other).eq('user_id',owner.id).eq('notification_key','unmarked'),'Unmarked direct delete');
    assert((await own(owner,other,preference))[0].expiry_days===11&&(await own(owner,other,state)).length===0,'Unmarked compatibility failed.');
    assert((await owner.client.schema('squiroo_mutation').rpc('write_notification_preferences_scoped',prefArgs(h,m,2))).error,'Private writer schema exposed.');
  }catch(error){errors.push(error);}
  finally{
    for(const actor of ids.reverse()){
      try{check(await admin.auth.admin.deleteUser(actor),'Delete fictional account');}
      catch(error){errors.push(error);}
    }
  }
  if(errors.length)throw new AggregateError(errors,'Membership strict notification boundary failed.');
}
