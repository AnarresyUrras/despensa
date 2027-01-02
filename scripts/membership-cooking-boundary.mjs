import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok)throw new Error(label);};
const check=(result,label)=>{if(result.error)throw new Error(label+' ('+(result.error.code??'unknown')+').');return result.data;};
const denied=(result,label)=>assert(result.error?.code==='42501',label);
const id=value=>{assert(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value),'Invalid fictional ID.');return value;};
const slot='set_normalized_cooking_slot',cook='complete_normalized_cooking',recook='recook_normalized_meal',
  plan='set_normalized_dated_meal_plan',due='complete_normalized_dated_meal_plan',clear='clear_normalized_meal_plan_history';
const routes=[slot,cook,recook,plan,due,clear];

// Real Auth and PostgREST, only the explicitly marked fictional home in the
// empty loopback CI project. Nothing activates strict mode in a hosted project.
export async function testCookingBoundary({target,sql,admin,runId}){
  assert(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId)&&target.url==='http://127.0.0.1:54321'&&
    sql('select count(*) from auth.users')==='0'&&sql('select count(*) from public.households')==='0'&&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0'&&sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral cooking boundary required.');
  const ids=[],errors=[],prefix='e2e-cooking-boundary-'+randomUUID();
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



  const berlinDay=offset=>sql("select ((statement_timestamp() at time zone 'Europe/Berlin')::date + ("+offset+"))::text");
  async function prepare(a,h,suffix,offset){
    const loc=(await rows(a,h,'location')).find(r=>r.type==='cabinet').id;
    const stock=check(await direct(a,h,'create_normalized_manual_stock',randomUUID(),{name:'Fixture rice '+suffix,ean:'',locationId:loc,
      freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:500,packUnit:'g',closed:1,opened:0,openedRemaining:null,
      remainingEstimated:false,min:0,expiry:''}),'Prepare fictional stock');
    const rid=randomUUID(),recookId=randomUUID();
    const ingredient={name:'Rice '+suffix,qty:250,unit:'g',stockId:stock.stockId,productId:stock.productId};
    for(const [recipeId,name] of [[rid,'Fixture cooked '+suffix],[recookId,'Fixture recook '+suffix]]){
      check(await direct(a,h,'mutate_normalized_recipe',randomUUID(),{id:recipeId,expected:null,changes:{name,recipeServings:2,ingredients:[],
        recipeIngredients:[ingredient]}}),'Prepare fictional recipe');
    }
    const freezerId='freezer-layout:'+randomUUID(),boxId='freezer-box:'+randomUUID(),layoutName='Fixture freezer '+suffix;
    check(await direct(a,h,'mutate_normalized_freezer_layout',randomUUID(),{id:freezerId,expectedLayouts:await rows(a,h,'freezer_layout'),
      next:{id:freezerId,name:layoutName,levels:1,rows:1,columns:1,preferred:false,
        compartments:[{id:boxId,name:'Box 1',level:0,row:0,column:0}]}}),'Prepare freezer destination');
    const date=berlinDay(offset),oldDate=berlinDay(-61-offset),oldId='plan:'+oldDate;
    const old={id:oldId,date:oldDate,mealId:rid,mealName:'Fixture cooked '+suffix,portions:1,done:true};
    // Only this fixture's old completed plan. No provider function or real household is changed.
    sql("begin; insert into public.household_storage_v2_transactions values ('"+id(h)+"',pg_current_xact_id()); insert into public.household_items(household_id,id,kind,data) values ('"+h+"','"+oldId+"','plan','"+JSON.stringify(old)+"'::jsonb); set constraints all immediate; delete from public.household_storage_v2_transactions where household_id='"+h+"'; commit");
    return {...stock,rid,recookId,freezerId,boxId,date,oldId};
  }
  try{
    const owner=await account('owner'),peer=await account('peer'),outsider=await account('outsider');
    const h=await home(owner,'strict'),other=await home(outsider,'unmarked');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    const otherInvite=check(await outsider.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join strict fixture');
    check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join unrelated fixture');
    const m=mid(h,owner),pm=mid(h,peer),om=mid(other,owner);
    const f=await prepare(owner,h,'one',1),g=await prepare(owner,h,'two',2),o=await prepare(owner,other,'other',1);
    const legacy={slot:1,mealId:f.rid,expected:null},legacyOp=randomUUID();
    check(await direct(owner,h,slot,legacyOp,legacy),'Unmarked cooking slot');
    check(await direct(owner,h,slot,randomUUID(),{slot:1,mealId:null,expected:await row(owner,h,'cook:1')}),'Clear unmarked slot');
    const beforeCutoff=opCount(h);
    sql("insert into squiroo_mutation.strict_stock_homes values ('"+h+"')");
    denied(await direct(owner,h,slot,legacyOp,legacy),'Unscoped slot receipt replay accepted');
    denied(await scoped(owner,h,m,slot,legacyOp,legacy),'Unscoped slot receipt adopted');
    assert(boundCount(legacyOp)==='0'&&opCount(h)===beforeCutoff,'Legacy operation was bound.');
    const operations=[];
    async function apply(a,member,workflow,payload){
      const op=randomUUID(),before=opCount(h);
      denied(await direct(a,h,workflow,op,payload),'Fresh direct route accepted '+workflow);
      denied(await scoped(a,h,randomUUID(),workflow,op,payload),'Wrong membership accepted '+workflow);
      if(workflow===cook||workflow===recook){
        // Legacy aliases cannot forge the prior V2 transaction opt-in marker.
        const alias=workflow===cook?'complete_cooking':'recook_meal';
        assert((await direct(a,h,alias,op,{...payload,_normalizedCooking:true})).error?.code==='PT426','Legacy alias bypassed V2 authorization.');
      }
      assert(boundCount(op)==='0'&&opCount(h)===before,'Direct denial wrote receipt.');
      const receipt=check(await scoped(a,h,member,workflow,op,payload),'Scoped '+workflow);
      assert(receipt.action===workflow&&boundCount(op)==='1'&&markers()==='0','Invalid scoped receipt.');
      const replay=check(await scoped(a,h,member,workflow,op,payload),'Scoped replay '+workflow);
      assert(isDeepStrictEqual(replay,{...receipt,replayed:true})&&opCount(h)===before+1,'Duplicate scoped write.');
      denied(await direct(a,h,workflow,op,payload),'Direct receipt replay accepted '+workflow);
      operations.push({workflow,op,payload}); return receipt;
    }
    async function cookingPayload(a,h,f,which){
      const recipeId=which===cook?f.rid:f.recookId,recipe=await row(a,h,recipeId);
      return {...(which===cook?{cook:await row(a,h,'cook:1')}:{mealId:recipeId}),medium:which===cook?2:1,small:0,
        cookedServings:2,expectedRecipeServings:2,expectedRecipeIngredients:recipe.recipeIngredients,freezerLayoutId:f.freezerId,freezerBoxId:f.boxId};
    }
    async function validActions(a,member,f){
      await apply(a,member,slot,{slot:1,mealId:f.rid,expected:null});
      await apply(a,member,cook,await cookingPayload(a,h,f,cook));
      const first=await row(a,h,f.stockId),batch=await row(a,h,f.rid);
      assert(first.closed===0&&first.openedRemaining===250&&batch.portions===2&&batch.box===f.boxId&&
        !(await rows(a,h,'cook')).some(x=>x.id==='cook:1'),'Measured cooking did not reconcile.');
      await apply(a,member,recook,await cookingPayload(a,h,f,recook));
      const second=await row(a,h,f.stockId),recooked=await row(a,h,f.recookId);
      assert(second.closed===0&&second.opened===0&&second.openedRemaining===null&&recooked.portions===1,'Recook did not reconcile.');
      const planPayload={date:f.date,mealId:f.recookId,portions:1,expected:null};
      await apply(a,member,plan,planPayload);
      const planId='plan:'+f.date,planRow=await row(a,h,planId);
      const dueReceipt=await apply(a,member,due,{planId,expected:planRow});
      assert(dueReceipt.status==='not_due'&&isDeepStrictEqual(await row(a,h,f.recookId),recooked),'Future plan deducted stock.');
      await apply(a,member,clear,{entries:[await row(a,h,f.oldId)]});
      assert(!(await rows(a,h,'plan')).some(x=>x.id===f.oldId),'Old history was not cleared.');
      const bad=randomUUID(),before=opCount(h);
      assert((await scoped(a,h,member,plan,bad,planPayload)).error?.code==='PT409','Stale plan accepted.');
      assert(boundCount(bad)==='0'&&markers()==='0'&&opCount(h)===before,'Stale plan wrote receipt.');
    }
    await validActions(owner,m,f);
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
    await validActions(fresh,freshMid,g);
    check(await direct(owner,other,slot,randomUUID(),{slot:1,mealId:o.rid,expected:null}),'Unmarked direct slot');
    check(await scoped(owner,other,om,cook,randomUUID(),await cookingPayload(owner,other,o,cook)),'Unmarked scoped cooking');
    check(await direct(owner,other,recook,randomUUID(),await cookingPayload(owner,other,o,recook)),'Unmarked direct recook');
    assert(markers()==='0','Scope marker persisted.');
    assert((await owner.client.schema('squiroo_mutation').from('stock_scopes').select('*')).error,'Private scope registry exposed.');
  }catch(error){errors.push(error);}
  finally{
    for(const actor of ids.reverse()){
      try{check(await admin.auth.admin.deleteUser(actor),'Delete fictional account');}
      catch(error){errors.push(error);}
    }
  }
  if(errors.length)throw new AggregateError(errors,'Membership strict cooking boundary failed.');
}
