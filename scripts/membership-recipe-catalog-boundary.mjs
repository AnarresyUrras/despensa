import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok)throw new Error(label);};
const check=(result,label)=>{if(result.error)throw new Error(label+' ('+(result.error.code??'unknown')+').');return result.data;};
const denied=(result,label)=>assert(result.error?.code==='42501',label);
const id=value=>{assert(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value),'Invalid fictional ID.');return value;};
const recipe='mutate_normalized_recipe',assignment='assign_normalized_recipe_stock',catalog='mutate_normalized_catalog_offer';

// Real Auth and PostgREST, only the explicitly marked fictional home in the
// empty loopback CI project. Nothing activates strict mode in a hosted project.
export async function testRecipeCatalogBoundary({target,sql,admin,runId}){
  assert(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId)&&target.url==='http://127.0.0.1:54321'&&
    sql('select count(*) from auth.users')==='0'&&sql('select count(*) from public.households')==='0'&&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0'&&sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral metadata boundary required.');
  const ids=[],errors=[],prefix='e2e-metadata-boundary-'+randomUUID();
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
  async function prepare(a,h){
    const loc=(await rows(a,h,'location')).find(r=>r.type==='cabinet').id;
    const stock=check(await direct(a,h,'create_normalized_manual_stock',randomUUID(),{name:'Fictional cream',ean:'1234',
      locationId:loc,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:200,packUnit:'g',
      closed:2,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''}),'Prepare fixture product');
    const rid=randomUUID();
    check(await direct(a,h,recipe,randomUUID(),{id:rid,expected:null,changes:{name:'Fictional soup',ingredients:[],
      recipeServings:2,recipeIngredients:[{name:'Cream',qty:150,unit:'g'}]}}),'Prepare fictional recipe');
    return {...stock,rid};
  }
  const recipePayload=async(a,h,f,qty,unit)=>{
    const expected=await row(a,h,f.rid);
    return {id:f.rid,expected,changes:{recipeIngredients:[{...expected.recipeIngredients[0],qty,unit}]}};
  };
  const assignmentPayload=async(a,h,f)=>({mealId:f.rid,stockId:f.stockId,index:0,expectedIngredients:(await row(a,h,f.rid)).recipeIngredients});
  async function catalogPayload(a,h,f,ean,packUnit){
    const expectedProduct=await row(a,h,f.productId);
    const expectedRecipes=(await rows(a,h,'meal')).filter(meal=>meal.recipeIngredients?.some(r=>r.productId===f.productId&&r.productEan&&r.productEan!==ean));
    return {id:f.productId,expectedProduct,expectedOffer:null,product:{...expectedProduct,ean,packUnit},offer:null,
      expectedRecipes,expectedStocks:(await rows(a,h,'stock')).filter(s=>s.productId===f.productId)};
  }
  async function invariant(a,h){
    return Promise.all(['stock','log','purchase','shopping'].map(kind=>rows(a,h,kind)));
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
    const beforeRows=await invariant(owner,h);
    const oldOps=[];
    async function legacy(workflow,payload){
      const op=randomUUID();check(await direct(owner,h,workflow,op,payload),'Unmarked direct '+workflow);
      oldOps.push({workflow,op,payload});
    }
    await legacy(recipe,await recipePayload(owner,h,f,1,'Stk'));
    await legacy(assignment,await assignmentPayload(owner,h,f));
    await legacy(catalog,await catalogPayload(owner,h,f,'2345','ml'));
    const beforeCutoff=opCount(h);
    sql("insert into squiroo_mutation.strict_stock_homes values ('"+h+"')");
    for(const {workflow,op,payload} of oldOps){
      denied(await direct(owner,h,workflow,op,payload),'Unscoped receipt replay accepted '+workflow);
      denied(await scoped(owner,h,m,workflow,op,payload),'Unscoped receipt adopted '+workflow);
      assert(boundCount(op)==='0','Unscoped operation was bound.');
    }
    assert(opCount(h)===beforeCutoff&&markers()==='0','Cutoff replay changed receipts or markers.');
    const operations=[];
    async function apply(a,member,workflow,payload){
      const op=randomUUID(),before=opCount(h);
      denied(await direct(a,h,workflow,op,payload),'Fresh direct route accepted '+workflow);
      assert(boundCount(op)==='0'&&opCount(h)===before,'Direct denial wrote receipt.');
      const receipt=check(await scoped(a,h,member,workflow,op,payload),'Scoped '+workflow);
      assert(receipt.action===workflow&&receipt.replayed===false&&boundCount(op)==='1'&&markers()==='0','Invalid scoped receipt.');
      const replay=check(await scoped(a,h,member,workflow,op,payload),'Scoped replay '+workflow);
      assert(isDeepStrictEqual(replay,{...receipt,replayed:true})&&opCount(h)===before+1,'Duplicate scoped write.');
      denied(await direct(a,h,workflow,op,payload),'Direct receipt replay accepted '+workflow);
      operations.push({workflow,op,payload}); return receipt;
    }
    async function validActions(a,member,qty,ean,unit){
      const edit=await recipePayload(a,h,f,qty,'Stk');
      const invalidMember=randomUUID();
      denied(await scoped(a,h,invalidMember,recipe,randomUUID(),edit),'Wrong membership accepted.');
      await apply(a,member,recipe,edit);
      await apply(a,member,assignment,await assignmentPayload(a,h,f));
      await apply(a,member,catalog,await catalogPayload(a,h,f,ean,unit));
      const currentRecipe=await row(a,h,f.rid),product=await row(a,h,f.productId);
      assert(currentRecipe.recipeIngredients[0].qty===qty&&currentRecipe.recipeIngredients[0].productEan===ean&&
        currentRecipe.recipeIngredients[0].productId===f.productId&&product.ean===ean&&product.packUnit===unit,'Metadata edit or redundant barcode correction failed.');
    }
    await validActions(owner,m,2,'3456','g');
    for(const {workflow,op,payload} of operations){
      denied(await scoped(peer,h,pm,workflow,op,payload),'Peer adopted another member operation.');
      denied(await scoped(outsider,h,om,workflow,randomUUID(),payload),'Outsider wrote fixture.');
    }
    const invalidOp=randomUUID(),beforeFailed=opCount(h);
    assert((await scoped(owner,h,m,recipe,invalidOp,operations[0].payload)).error?.code==='PT409','Stale recipe was accepted.');
    assert(boundCount(invalidOp)==='0'&&markers()==='0'&&opCount(h)===beforeFailed,'Failed validation left scope or receipt.');
    // Retire only synthetic peer; re-admission requires a fresh Auth login.
    sql("begin; insert into squiroo_mutation.membership_retirements values ('"+h+"','"+peer.id+"','"+pm+"',clock_timestamp()); delete from public.household_members where household_id='"+h+"' and user_id='"+peer.id+"' and membership_id='"+pm+"'; commit");
    const fresh=await signIn(peer);
    check(await fresh.client.rpc('join_household',{invite_code:invite}),'Fresh peer rejoin');
    const freshMid=mid(h,fresh);assert(freshMid!==pm,'Retired membership reused.');
    const freshRequests=[[recipe,await recipePayload(fresh,h,f,3,'Stk')],[assignment,await assignmentPayload(fresh,h,f)],
      [catalog,await catalogPayload(fresh,h,f,'7890','ml')]];
    for(const [workflow,payload] of freshRequests){
      const op=randomUUID(),before=opCount(h);
      denied(await direct(peer,h,workflow,op,payload),'Old bearer used direct route.');
      denied(await scoped(peer,h,freshMid,workflow,op,payload),'Old bearer adopted fresh membership.');
      denied(await scoped(fresh,h,pm,workflow,op,payload),'Fresh bearer adopted retired membership.');
      assert(boundCount(op)==='0'&&opCount(h)===before,'Denied retired call wrote receipt.');
    }
    await validActions(fresh,freshMid,3,'7890','ml');
    assert(isDeepStrictEqual(await invariant(owner,h),beforeRows),'Metadata changed stock, history or unrelated shopping rows.');
    // No implicit project-wide activation: unrelated household still supports
    // both original direct and typed scoped transport.
    check(await direct(owner,other,recipe,randomUUID(),await recipePayload(owner,other,g,2,'Stk')),'Unmarked direct recipe edit');
    check(await scoped(owner,other,om,assignment,randomUUID(),await assignmentPayload(owner,other,g)),'Unmarked scoped assignment');
    check(await direct(owner,other,catalog,randomUUID(),await catalogPayload(owner,other,g,'9999','ml')),'Unmarked direct catalog edit');
    assert(markers()==='0','Scope marker persisted.');
    assert((await owner.client.schema('squiroo_mutation').from('stock_scopes').select('*')).error,'Private scope registry exposed.');
  }catch(error){errors.push(error);}
  finally{
    for(const actor of ids.reverse()){
      try{check(await admin.auth.admin.deleteUser(actor),'Delete fictional account');}
      catch(error){errors.push(error);}
    }
  }
  if(errors.length)throw new AggregateError(errors,'Membership strict recipe/catalog boundary failed.');
}
