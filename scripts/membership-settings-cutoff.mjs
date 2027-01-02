import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok)throw new Error(label);};
const check=(result,label)=>{if(result.error)throw new Error(label+' ('+(result.error.code??'unknown')+').');return result.data;};
const denied=(result,label)=>assert(result.error?.code==='42501',label);
const id=value=>{assert(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value),'Invalid fictional ID.');return value;};
// Real Auth and PostgREST, only the explicitly marked fictional home in the
// empty loopback CI project. Nothing activates strict mode in a hosted project.
export async function testSettingsBoundary({target,sql,admin,runId}){
  assert(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId)&&target.url==='http://127.0.0.1:54321'&&
    sql('select count(*) from auth.users')==='0'&&sql('select count(*) from public.households')==='0'&&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0'&&sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral settings boundary required.');
  const ids=[],errors=[],prefix='e2e-settings-boundary-'+randomUUID();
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

  const budget={monthly:{},mealCents:null,basket:[],waste:[]};
  const revised={...budget,mealCents:250},again={...budget,mealCents:450};
  const run=(a,h,name,params,m)=>a.client.rpc((m===undefined?'':'membership_')+name,{p_household_id:h,...(m===undefined?{}:{p_membership_id:m}),...params});
  const saveBudget=(a,h,rev,data,m)=>run(a,h,'save_household_food_budget',{p_expected_revision:rev,p_settings:data},m);
  const savePromo=(a,h,pid,rev,data,m)=>run(a,h,'save_active_promotion',{p_id:pid,p_expected_revision:rev,p_data:data},m);
  const setEmail=(a,h,enabled,m)=>run(a,h,'set_restock_email_preference',{p_enabled:enabled},m);
  const email=async(a,h)=>check(await a.client.rpc('get_restock_email_preference',{p_household_id:h}),'Read personal preference').enabled;
  const berlinDay=offset=>sql("select ((statement_timestamp() at time zone 'Europe/Berlin')::date + ("+offset+"))::text");
  async function prepare(a,h){
    const pid='product-'+randomUUID(),promoId=randomUUID();
    check(await a.client.rpc('mutate_normalized_catalog_offer',{p_household_id:h,p_operation_id:randomUUID(),p_payload:{
      id:pid,expectedProduct:null,expectedOffer:null,product:{id:pid,name:'Fictional pears',ean:'',categoryId:null,defaultLocationId:null,stockUnit:'packages',packSize:500,packUnit:'g'},
      offer:{usualCents:300,targetCents:150,observations:[]}}}),'Prepare fictional product');
    const promo={productId:pid,shop:'Fictional market',date:berlinDay(0),amountCents:100,size:500,unit:'g',validFrom:berlinDay(0),validUntil:berlinDay(5),source:'Fictional flyer',active:true};
    assert(check(await saveBudget(a,h,0,budget),'Prepare budget').revision===1,'Budget revision');
    assert(check(await savePromo(a,h,promoId,0,promo),'Prepare promotion')===1,'Promotion revision');
    assert(check(await setEmail(a,h,true),'Prepare preference').enabled===true,'Preference failed');
    return {promoId,promo};
  }
  try{
    const owner=await account('owner'),peer=await account('peer'),outsider=await account('outsider');
    const h=await home(owner,'strict'),other=await home(outsider,'unmarked');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join strict fixture');
    const otherInvite=check(await outsider.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join unrelated fixture');
    const m=mid(h,owner),pm=mid(h,peer),om=mid(other,owner);
    const f=await prepare(owner,h),g=await prepare(owner,other);
    check(await setEmail(peer,h,true),'Prepare peer personal preference');
    const newPromo={...f.promo,amountCents:125};
    sql("insert into squiroo_mutation.strict_stock_homes values ('"+h+"')");
    denied(await saveBudget(owner,h,0,budget),'Legacy budget replay accepted');
    denied(await savePromo(owner,h,f.promoId,0,f.promo),'Legacy promotion replay accepted');
    denied(await setEmail(owner,h,false),'Legacy preference accepted');
    denied(await saveBudget(owner,h,1,revised,om),'Wrong membership accepted');
    denied(await savePromo(outsider,h,f.promoId,1,newPromo,m),'Outsider accepted');
    denied(await setEmail(peer,h,false,m),'Peer adopted owner membership');
    assert(check(await saveBudget(owner,h,1,revised,m),'Scoped budget').revision===2,'Scoped budget revision');
    assert(check(await saveBudget(owner,h,1,revised,m),'Budget replay').revision===2,'Budget replay revision');
    assert(check(await savePromo(owner,h,f.promoId,1,newPromo,m),'Scoped promotion')===2,'Scoped promotion revision');
    assert(check(await savePromo(owner,h,f.promoId,1,newPromo,m),'Promotion replay')===2,'Promotion replay revision');
    assert((await saveBudget(owner,h,1,budget,m)).error?.code==='PT409','Stale budget accepted');
    assert((await savePromo(owner,h,f.promoId,1,f.promo,m)).error?.code==='PT409','Stale promo accepted');
    assert(check(await setEmail(owner,h,false,m),'Scoped preference').enabled===false,'Scoped preference not saved');
    assert(await email(peer,h)===true,'Owner changed peer preference');
    sql("begin; insert into squiroo_mutation.membership_retirements values ('"+h+"','"+peer.id+"','"+pm+"',clock_timestamp()); delete from public.household_members where household_id='"+h+"' and user_id='"+peer.id+"' and membership_id='"+pm+"'; commit");
    const fresh=await signIn(peer);
    check(await fresh.client.rpc('join_household',{invite_code:invite}),'Fresh peer rejoin');
    const freshMid=mid(h,fresh);assert(freshMid!==pm,'Retired membership reused.');
    denied(await saveBudget(peer,h,2,again,freshMid),'Old bearer budget accepted');
    denied(await savePromo(peer,h,f.promoId,2,f.promo,freshMid),'Old bearer promotion accepted');
    denied(await setEmail(peer,h,true,freshMid),'Old bearer preference accepted');
    denied(await saveBudget(fresh,h,2,again,pm),'Fresh bearer adopted retired membership');
    denied(await savePromo(fresh,h,f.promoId,2,f.promo,pm),'Fresh bearer adopted retired promotion membership');
    denied(await setEmail(fresh,h,true,pm),'Fresh bearer adopted retired preference membership');
    denied(await saveBudget(fresh,h,2,again),'Fresh bearer direct write accepted');
    assert(await email(fresh,h)===false,'Retired personal preference survived cascade');
    assert(check(await saveBudget(fresh,h,2,again,freshMid),'Fresh scoped budget').revision===3,'Fresh scoped budget failed');
    assert(check(await savePromo(fresh,h,f.promoId,2,f.promo,freshMid),'Fresh scoped promotion')===3,'Fresh scoped promotion failed');
    assert(check(await setEmail(fresh,h,true,freshMid),'Fresh scoped preference').enabled===true&&await email(owner,h)===false,'Peer changed owner data');
    assert(check(await saveBudget(owner,other,1,revised),'Unmarked direct budget').revision===2&&
      check(await savePromo(owner,other,g.promoId,1,{...g.promo,amountCents:125}),'Unmarked promotion')===2&&
      check(await setEmail(owner,other,false),'Unmarked preference').enabled===false,'Unmarked compatibility failed.');
    assert((await owner.client.schema('squiroo_mutation').rpc('set_restock_email_preference_internal',{p_household_id:h,p_enabled:true,p_scoped:true})).error,'Private settings helper exposed.');
  }catch(error){errors.push(error);}
  finally{
    for(const actor of ids.reverse()){
      try{check(await admin.auth.admin.deleteUser(actor),'Delete fictional account');}
      catch(error){errors.push(error);}
    }
  }
  if(errors.length)throw new AggregateError(errors,'Membership strict settings boundary failed.');
}
