import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok)throw new Error(label);};
const check=(result,label)=>{if(result.error)throw new Error(label+' ('+(result.error.code??'unknown')+').');return result.data;};
const denied=(result,label)=>assert(result.error?.code==='42501',label);
const id=value=>{assert(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value),'Invalid fictional ID.');return value;};
const location='manage_normalized_pantry_location',rename='rename_normalized_pantry_location',layout='save_normalized_kitchen_layout',
  autoLayout='save_normalized_kitchen_layout_with_locations';
const routes=[location,rename,layout,autoLayout];

// Real Auth and PostgREST, only the explicitly marked fictional home in the
// empty loopback CI project. Nothing activates strict mode in a hosted project.
export async function testKitchenBoundary({target,sql,admin,runId}){
  assert(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId)&&target.url==='http://127.0.0.1:54321'&&
    sql('select count(*) from auth.users')==='0'&&sql('select count(*) from public.households')==='0'&&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0'&&sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral kitchen boundary required.');
  const ids=[],errors=[],prefix='e2e-kitchen-boundary-'+randomUUID();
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





  const layoutId='kitchen-layout:household';
  const emptyLayout={id:layoutId,walls:[{id:'wall:a',name:'Fixture wall',width:24,height:14,furniture:[]}]};
  const furniture=(id,name,x,type,locationId)=>({id,name,type,color:'#F1E9D7',x,y:0,width:3,height:2,locationId});
  const getLayout=async(a,h)=>(await rows(a,h,'kitchen_layout')).find(v=>v.id===layoutId)??null;
  const append=(previous,item)=>({...previous,walls:[{...previous.walls[0],furniture:[...previous.walls[0].furniture,item]}]});
  try{
    const owner=await account('owner'),peer=await account('peer'),outsider=await account('outsider');
    const h=await home(owner,'strict'),other=await home(outsider,'unmarked');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    const otherInvite=check(await outsider.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join strict fixture');
    check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join unrelated fixture');
    const m=mid(h,owner),pm=mid(h,peer),om=mid(other,owner);
    const legacy={mode:'create',name:'Fixture legacy shelf'},legacyOp=randomUUID();
    check(await direct(owner,h,location,legacyOp,legacy),'Unmarked location');
    const beforeCutoff=opCount(h),beforeStock=await rows(owner,h,'stock'),beforePurchases=await rows(owner,h,'purchase');
    sql("insert into squiroo_mutation.strict_stock_homes values ('"+h+"')");
    denied(await direct(owner,h,location,legacyOp,legacy),'Unscoped location receipt replay accepted');
    denied(await scoped(owner,h,m,location,legacyOp,legacy),'Unscoped location receipt adopted');
    assert(boundCount(legacyOp)==='0'&&opCount(h)===beforeCutoff,'Legacy operation was bound.');
    const operations=[];
    async function apply(a,member,workflow,payload){
      const op=randomUUID(),before=opCount(h);
      denied(await direct(a,h,workflow,op,payload),'Fresh direct route accepted '+workflow);
      denied(await scoped(a,h,randomUUID(),workflow,op,payload),'Wrong membership accepted '+workflow);
      if(workflow===rename)assert((await direct(a,h,'rename_pantry_location',op,payload)).error?.code==='PT426','Legacy rename accepted V2.');
      if(workflow===layout){
        const legacyNext={...payload.next,walls:payload.next.walls.map(w=>({...w,furniture:w.furniture.map(item=>({...item,locationId:null}))}))};
        assert((await direct(a,h,'save_kitchen_layout',op,{expected:payload.expected,next:legacyNext})).error?.code==='PT426','Legacy kitchen accepted V2.');
      }
      assert(boundCount(op)==='0'&&opCount(h)===before,'Direct denial wrote receipt.');
      const receipt=check(await scoped(a,h,member,workflow,op,payload),'Scoped '+workflow);
      assert(receipt.action===workflow&&boundCount(op)==='1'&&markers()==='0','Invalid scoped receipt.');
      const replay=check(await scoped(a,h,member,workflow,op,payload),'Scoped replay '+workflow);
      assert(isDeepStrictEqual(replay,{...receipt,replayed:true})&&opCount(h)===before+(workflow===autoLayout?2:1),'Duplicate scoped write or missing child receipt.');
      denied(await direct(a,h,workflow,op,payload),'Direct receipt replay accepted '+workflow);
      operations.push({workflow,op,payload}); return {receipt,op};
    }
    async function validActions(a,member,suffix,x){
      const originalName='Fixture shelf '+suffix,renamed='Fixture renamed '+suffix;
      const {receipt:created}=await apply(a,member,location,{mode:'create',name:originalName});
      const manualId=created.locationId;
      await apply(a,member,rename,{locationId:manualId,expectedName:originalName,name:renamed});
      assert((await row(a,h,manualId)).customName===renamed,'Rename not saved.');
      const prior=await getLayout(a,h),next=append(prior??emptyLayout,furniture('manual-'+suffix,'Manual shelf '+suffix,x,'shelf',manualId));
      await apply(a,member,layout,{expected:prior,next});
      assert(isDeepStrictEqual(await getLayout(a,h),next),'Layout not saved.');
      const itemId='bowl-'+suffix,autoId='loc-'+randomUUID(),invalidId='loc-'+randomUUID();
      const autoNext=append(next,furniture(itemId,'Bowl '+suffix,x+3,'fruit-bowl',null));
      const last=autoNext.walls[0].furniture.length-1,invalidNext=structuredClone(autoNext);
      invalidNext.walls[0].furniture[last].x=x+1;
      const bad=randomUUID(),before=opCount(h);
      assert((await scoped(a,h,member,autoLayout,bad,{expected:next,next:invalidNext,autoLocations:[{itemId,locationId:invalidId}]})).error?.code==='22023',
        'Invalid nested geometry accepted.');
      assert(boundCount(bad)==='0'&&opCount(h)===before&&markers()==='0'&&isDeepStrictEqual(await getLayout(a,h),next)&&
        !(await rows(a,h,'location')).some(r=>r.id===invalidId),'Invalid nested geometry left partial data.');
      const {receipt,op}=await apply(a,member,autoLayout,{expected:next,next:autoNext,autoLocations:[{itemId,locationId:autoId}]});
      assert(receipt.createdLocations.length===1&&receipt.createdLocations[0].locationId===autoId,'Automatic location not created.');
      const actual=await getLayout(a,h);
      assert(actual.walls[0].furniture[last].locationId===autoId,'Automatic mapping not saved.');
      const childOp=id(sql("select o.operation_id from public.inventory_operations o where o.household_id='"+h+
        "' and o.request->>'action'='save_normalized_kitchen_layout' and o.request::text like '%"+autoId+"%' and not exists(select 1 from squiroo_mutation.operation_memberships b where b.household_id=o.household_id and b.operation_id=o.operation_id)"));
      const childRequest=JSON.parse(sql("select request->'payload' from public.inventory_operations where household_id='"+h+"' and operation_id='"+childOp+"'"));
      assert(childOp!==op&&isDeepStrictEqual(childRequest,{expected:next,next:actual})&&boundCount(childOp)==='0','Nested receipt trace changed.');
      denied(await direct(a,h,layout,childOp,childRequest),'Direct nested receipt replay accepted.');
      denied(await scoped(a,h,member,layout,childOp,childRequest),'Scoped nested receipt adopted.');
      assert((await a.client.schema('squiroo_mutation').rpc('save_kitchen_layout_inner',{p_household_id:h,p_operation_id:randomUUID(),
        p_payload:childRequest,p_parent_operation_id:op})).error,'Private nested helper callable.');
      assert(boundCount(childOp)==='0'&&markers()==='0','Nested replay wrote a marker or binding.');
    }
    await validActions(owner,m,'one',0);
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
    await validActions(fresh,freshMid,'two',6);
    assert(isDeepStrictEqual(await rows(owner,h,'stock'),beforeStock)&&isDeepStrictEqual(await rows(owner,h,'purchase'),beforePurchases),'Kitchen changed stock or expenses.');
    const otherBefore=opCount(other),itemId='other-bowl',autoId='loc-'+randomUUID(),otherNext=append(emptyLayout,furniture(itemId,'Other bowl',0,'fruit-bowl',null));
    const unmarked={expected:null,next:otherNext,autoLocations:[{itemId,locationId:autoId}]},unmarkedOp=randomUUID();
    const receipt=check(await direct(owner,other,autoLayout,unmarkedOp,unmarked),'Unmarked direct nested kitchen save');
    assert(isDeepStrictEqual(check(await direct(owner,other,autoLayout,unmarkedOp,unmarked),'Unmarked nested replay'),{...receipt,replayed:true})&&
      opCount(other)===otherBefore+2,'Unmarked nested compatibility broken.');
    const otherLayout=await getLayout(owner,other);
    check(await scoped(owner,other,om,layout,randomUUID(),{expected:otherLayout,next:otherLayout}),'Unmarked scoped plain layout');
    assert(markers()==='0','Scope marker persisted.');
    assert((await owner.client.schema('squiroo_mutation').from('stock_scopes').select('*')).error,'Private scope registry exposed.');
  }catch(error){errors.push(error);}
  finally{
    for(const actor of ids.reverse()){
      try{check(await admin.auth.admin.deleteUser(actor),'Delete fictional account');}
      catch(error){errors.push(error);}
    }
  }
  if(errors.length)throw new AggregateError(errors,'Membership strict kitchen boundary failed.');
}
