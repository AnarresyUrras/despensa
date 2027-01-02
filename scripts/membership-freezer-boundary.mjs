import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok)throw new Error(label);};
const check=(result,label)=>{if(result.error)throw new Error(label+' ('+(result.error.code??'unknown')+').');return result.data;};
const denied=(result,label)=>assert(result.error?.code==='42501',label);
const id=value=>{assert(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value),'Invalid fictional ID.');return value;};
const layout='mutate_normalized_freezer_layout',create='create_normalized_freezer_batch',adjust='adjust_normalized_freezer_portion',
  transfer='transfer_normalized_freezer_portions',edit='edit_normalized_freezer_ingredient',clear='clear_normalized_freezer_batch';
const routes=[layout,create,adjust,transfer,edit,clear];

// Real Auth and PostgREST, only the explicitly marked fictional home in the
// empty loopback CI project. Nothing activates strict mode in a hosted project.
export async function testFreezerBoundary({target,sql,admin,runId}){
  assert(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId)&&target.url==='http://127.0.0.1:54321'&&
    sql('select count(*) from auth.users')==='0'&&sql('select count(*) from public.households')==='0'&&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0'&&sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral freezer boundary required.');
  const ids=[],errors=[],prefix='e2e-freezer-boundary-'+randomUUID();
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
  const direct=(a,h,workflow,op,payload)=>a.client.rpc(workflow,{p_household_id:h,p_operation_id:op,p_payload:payload});
  const scoped=(a,h,m,workflow,op,payload)=>a.client.rpc('run_membership_inventory_workflow',{
    p_household_id:h,p_membership_id:m,p_workflow:workflow,p_operation_id:op,p_payload:payload});
  const markers=()=>sql('select count(*) from squiroo_mutation.stock_scopes');
  const opCount=h=>Number(sql("select count(*) from public.inventory_operations where household_id='"+h+"'"));
  const boundCount=op=>sql("select count(*) from squiroo_mutation.operation_memberships where operation_id='"+id(op)+"'");
  const rows=async(a,h,kind)=>check(await a.client.from('household_items').select('data').eq('household_id',h).eq('kind',kind).order('id'),'Read fixture kind').map(row=>row.data);
  const row=async(a,h,item)=>check(await a.client.from('household_items').select('data').eq('household_id',h).eq('id',item).single(),'Read fixture row').data;


  const layoutPayload=async(a,h,f,preferred)=>({id:f.id,expectedLayouts:await rows(a,h,'freezer_layout'),next:{...f.data,preferred}});
  const batchPayload=(f,batch)=>({meal:{id:batch,name:'Fixture frozen ingredient',date:'2026-12-19',portions:3,small:0,
    location:f.data.name,box:'',category:'',photoPath:'',pdfPath:'',recipeUrl:'',recipeText:'',ingredients:[],freezerItemType:'ingredient'}});
  async function prepare(a,h){
    const id='freezer-layout:'+randomUUID(),box='freezer-box:'+randomUUID();
    const f={id,box,data:{id,name:'Fixture freezer',levels:1,rows:1,columns:1,preferred:false,
      compartments:[{id:box,name:'Box 1',level:0,row:0,column:0}]}};
    const payload=await layoutPayload(a,h,f,false),op=randomUUID();
    check(await direct(a,h,layout,op,payload),'Prepare unmarked layout');
    return {...f,payload,op};
  }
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
    denied(await direct(owner,h,layout,f.op,f.payload),'Unscoped layout receipt replay accepted');
    denied(await scoped(owner,h,m,layout,f.op,f.payload),'Unscoped layout receipt adopted');
    assert(boundCount(f.op)==='0'&&opCount(h)===beforeCutoff,'Legacy operation was bound.');
    const operations=[];
    async function apply(a,member,workflow,payload){
      const op=workflow===create?payload.meal.id:randomUUID(),before=opCount(h);
      denied(await direct(a,h,workflow,op,payload),'Fresh direct route accepted '+workflow);
      denied(await scoped(a,h,randomUUID(),workflow,op,payload),'Wrong membership accepted '+workflow);
      if(workflow===create){
        // The legacy alias cannot create the same V2 batch even with a
        // forged opt-in flag; the private transaction marker is inaccessible.
        const aliasPayload={...payload,_normalizedCooking:true};
        assert((await direct(a,h,'create_cooked_meal',op,aliasPayload)).error?.code==='PT426','Legacy alias bypassed V2 authorization.');
      }
      assert(boundCount(op)==='0'&&opCount(h)===before,'Direct denial wrote receipt.');
      const receipt=check(await scoped(a,h,member,workflow,op,payload),'Scoped '+workflow);
      assert(receipt.action===workflow&&boundCount(op)==='1'&&markers()==='0','Invalid scoped receipt.');
      const replay=check(await scoped(a,h,member,workflow,op,payload),'Scoped replay '+workflow);
      assert(isDeepStrictEqual(replay,{...receipt,replayed:true})&&opCount(h)===before+1,'Duplicate scoped write.');
      denied(await direct(a,h,workflow,op,payload),'Direct receipt replay accepted '+workflow);
      operations.push({workflow,op,payload}); return receipt;
    }
    const beforePantry=await rows(owner,h,'stock'),beforePurchases=await rows(owner,h,'purchase');
    async function validActions(a,member,preferred){
      await apply(a,member,layout,await layoutPayload(a,h,f,preferred));
      assert((await row(a,h,f.id)).preferred===preferred,'Layout update failed.');
      const batch=randomUUID();
      await apply(a,member,create,batchPayload(f,batch));
      assert((await row(a,h,batch)).portions===3,'Created freezer batch has incorrect quantity.');
      await apply(a,member,adjust,{mealId:batch,size:'any',delta:1});
      assert((await row(a,h,batch)).portions===4,'Portion adjustment failed.');
      await apply(a,member,transfer,{id:batch,total:4,source:{location:f.data.name,box:''},
        destination:{location:f.data.name,box:f.box},expectedLocations:[{location:f.data.name,box:'',medium:4,small:0}]});
      const moved=await row(a,h,batch);
      assert(moved.portions===4&&moved.box===f.box,'Transfer did not conserve portions.');
      const changes={name:'Renamed ingredient',date:'2026-12-19',category:'Other',freezerItemType:'ingredient'};
      await apply(a,member,edit,{id:batch,expected:moved,changes});
      const renamed=await row(a,h,batch);
      assert(isDeepStrictEqual(renamed,{...moved,...changes}),'Ingredient edit changed quantities or storage.');
      const cp={id:batch,expected:renamed};
      await apply(a,member,clear,cp);
      const cleared=await row(a,h,batch);
      assert(cleared.portions===0&&cleared.name==='Renamed ingredient','Clearing destroyed metadata or left portions.');
      const bad=randomUUID(),before=opCount(h);
      assert((await scoped(a,h,member,clear,bad,cp)).error?.code==='PT409','Stale clear accepted.');
      assert(boundCount(bad)==='0'&&markers()==='0'&&opCount(h)===before,'Stale clear wrote receipt.');
    }
    await validActions(owner,m,true);
    for(const {workflow,op,payload} of operations){
      denied(await scoped(peer,h,pm,workflow,op,payload),'Peer adopted another member operation.');
      denied(await scoped(outsider,h,om,workflow,randomUUID(),payload),'Outsider wrote fixture.');
    }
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
    await validActions(fresh,freshMid,false);
    assert(isDeepStrictEqual(await rows(owner,h,'stock'),beforePantry)&&isDeepStrictEqual(await rows(owner,h,'purchase'),beforePurchases),'Unrelated stock or purchases changed.');
    check(await direct(owner,other,layout,randomUUID(),await layoutPayload(owner,other,g,true)),'Unmarked direct layout');
    const batch=randomUUID();
    check(await direct(owner,other,create,batch,batchPayload(g,batch)),'Unmarked direct creation');
    check(await scoped(owner,other,om,adjust,randomUUID(),{mealId:batch,size:'any',delta:1}),'Unmarked scoped adjustment');
    assert(markers()==='0','Scope marker persisted.');
    assert((await owner.client.schema('squiroo_mutation').from('stock_scopes').select('*')).error,'Private scope registry exposed.');
  }catch(error){errors.push(error);}
  finally{
    for(const actor of ids.reverse()){
      try{check(await admin.auth.admin.deleteUser(actor),'Delete fictional account');}
      catch(error){errors.push(error);}
    }
  }
  if(errors.length)throw new AggregateError(errors,'Membership strict freezer boundary failed.');
}
