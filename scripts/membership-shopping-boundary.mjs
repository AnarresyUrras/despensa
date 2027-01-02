import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok)throw new Error(label);};
const check=(result,label)=>{if(result.error)throw new Error(label+' ('+(result.error.code??'unknown')+').');return result.data;};
const denied=(result,label)=>assert(result.error?.code==='42501',label);
const id=value=>{assert(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value),'Invalid fictional ID.');return value;};
const shortages='add_normalized_recipe_shortages',promotion='add_promotion_to_shopping',recommend='set_normalized_shopping_recommendations',
  visibility='set_normalized_shopping_suggestion_visibility',restock='add_normalized_restock_shopping_item',checkRestock='mutate_normalized_restock_shopping_item';
const routes=[shortages,promotion,recommend,visibility,restock,checkRestock];

// Real Auth and PostgREST, only the explicitly marked fictional home in the
// empty loopback CI project. Nothing activates strict mode in a hosted project.
export async function testShoppingBoundary({target,sql,admin,runId}){
  assert(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId)&&target.url==='http://127.0.0.1:54321'&&
    sql('select count(*) from auth.users')==='0'&&sql('select count(*) from public.households')==='0'&&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0'&&sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral shopping boundary required.');
  const ids=[],errors=[],prefix='e2e-shopping-boundary-'+randomUUID();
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
  async function prepare(a,h,suffix){
    const loc=(await rows(a,h,'location')).find(r=>r.type==='cabinet').id,today=berlinDay(0);
    const stock=check(await direct(a,h,'create_normalized_manual_stock',randomUUID(),{name:'Fixture restock '+suffix,ean:'',locationId:loc,
      freezerLayoutId:null,freezerBoxId:null,stockUnit:'cans',packSize:400,packUnit:'g',closed:3,opened:0,openedRemaining:null,
      remainingEstimated:false,min:1,expiry:''}),'Prepare fictional stock');
    const rule=check(await a.client.rpc('save_inventory_consumption_rule_checked',{p_household_id:h,p_stock_id:stock.stockId,p_expected_unit:'cans',
      p_expected_revision:null,p_rule:{startDate:today,quantity:2,interval:1,intervalUnit:'day',minimumStock:7,enabled:true,notificationsEnabled:true}}),'Prepare restock rule');
    const hiddenName='Fixture hidden '+suffix;
    const hiddenStock=check(await direct(a,h,'create_normalized_manual_stock',randomUUID(),{name:hiddenName,ean:'',locationId:loc,
      freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:400,packUnit:'g',closed:1,opened:0,openedRemaining:null,
      remainingEstimated:false,min:4,expiry:''}),'Prepare hidden suggestion');
    const pid='product-'+randomUUID(),promoPid='product-'+randomUUID(),obsId=randomUUID(),promoId=randomUUID(),productName='Fixture optimizer '+suffix,
      shop='Fixture market '+suffix;
    const product={id:pid,name:productName,ean:'',categoryId:null,defaultLocationId:null,stockUnit:'packages',packSize:500,packUnit:'g'};
    check(await direct(a,h,'mutate_normalized_catalog_offer',randomUUID(),{id:pid,expectedProduct:null,expectedOffer:null,product,
      offer:{usualCents:300,targetCents:150,observations:[{id:obsId,date:today,shop,amountCents:100,size:500,unit:'g'}]}}),'Prepare price observation');
    const manual=check(await direct(a,h,'add_normalized_manual_shopping_item',randomUUID(),{name:productName}),'Prepare manual shopping row');
    check(await direct(a,h,'mutate_normalized_catalog_offer',randomUUID(),{id:promoPid,expectedProduct:null,expectedOffer:null,
      product:{...product,id:promoPid,name:'Fixture promo '+suffix},offer:{usualCents:300,targetCents:150,observations:[]}}),'Prepare promotion product');
    check(await a.client.rpc('save_active_promotion',{p_household_id:h,p_id:promoId,p_expected_revision:0,
      p_data:{productId:promoPid,shop,date:today,amountCents:100,size:500,unit:'g',validFrom:today,validUntil:berlinDay(5),source:'Fictional flyer',active:true}}),'Prepare promotion');
    return {...stock,rule,hiddenStock,hiddenName,pid,promoId,obsId,shop,productName,shoppingId:manual.shoppingId,today,suffix};
  }
  function shortagePayload(suffix){
    const name='Fixture lentils '+suffix,id='physical-manual:'+JSON.stringify([name.toLowerCase(),'g']);
    return {entries:[{id,name,qty:200,unit:'g',expected:null}]};
  }
  try{
    const owner=await account('owner'),peer=await account('peer'),outsider=await account('outsider');
    const h=await home(owner,'strict'),other=await home(outsider,'unmarked');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    const otherInvite=check(await outsider.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join strict fixture');
    check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join unrelated fixture');
    const m=mid(h,owner),pm=mid(h,peer),om=mid(other,owner);
    const f=await prepare(owner,h,'one'),g=await prepare(owner,h,'two'),o=await prepare(owner,other,'other');
    const legacy=shortagePayload('legacy'),legacyOp=randomUUID();
    check(await direct(owner,h,shortages,legacyOp,legacy),'Unmarked shortage');
    const beforeCutoff=opCount(h),beforeStock=await rows(owner,h,'stock'),beforePurchases=await rows(owner,h,'purchase');
    sql("insert into squiroo_mutation.strict_stock_homes values ('"+h+"')");
    denied(await direct(owner,h,shortages,legacyOp,legacy),'Unscoped shortage receipt replay accepted');
    denied(await scoped(owner,h,m,shortages,legacyOp,legacy),'Unscoped shortage receipt adopted');
    assert(boundCount(legacyOp)==='0'&&opCount(h)===beforeCutoff,'Legacy operation was bound.');
    const operations=[];
    async function apply(a,member,workflow,payload){
      const op=randomUUID(),before=opCount(h);
      denied(await direct(a,h,workflow,op,payload),'Fresh direct route accepted '+workflow);
      denied(await scoped(a,h,randomUUID(),workflow,op,payload),'Wrong membership accepted '+workflow);
      if(workflow===restock){
        denied(await direct(a,h,'add_restock_shopping_item',op,payload),'Legacy restock alias bypassed strict scope.');
      }
      assert(boundCount(op)==='0'&&opCount(h)===before,'Direct denial wrote receipt.');
      const receipt=check(await scoped(a,h,member,workflow,op,payload),'Scoped '+workflow);
      assert(receipt.action===workflow&&boundCount(op)==='1'&&markers()==='0','Invalid scoped receipt.');
      const replay=check(await scoped(a,h,member,workflow,op,payload),'Scoped replay '+workflow);
      assert(isDeepStrictEqual(replay,{...receipt,replayed:true})&&opCount(h)===before+1,'Duplicate scoped write.');
      denied(await direct(a,h,workflow,op,payload),'Direct receipt replay accepted '+workflow);
      if(workflow===restock)denied(await direct(a,h,'add_restock_shopping_item',op,payload),'Legacy restock adopted receipt.');
      operations.push({workflow,op,payload}); return {receipt,op};
    }
    const restockPayload=f=>({stockId:f.stockId,revision:f.rule.revision});
    async function validActions(a,member,f){
      const short=shortagePayload(f.suffix);
      await apply(a,member,shortages,short);
      assert((await row(a,h,short.entries[0].id)).qty===200,'Shortage was not persisted.');
      const {receipt:promo}=await apply(a,member,promotion,{id:f.promoId,revision:1,packages:2});
      assert((await row(a,h,promo.shoppingId)).qty===1000,'Promotion quantity incorrect.');
      const shopping=await row(a,h,f.shoppingId);
      const advice={shopping,productId:f.pid,productName:f.productName,shop:f.shop,referenceId:f.obsId,purchaseId:null,observedOn:f.today,
        source:'catalog',packageSize:500,unit:'g',packages:1,amount:500,excess:0,required:500,assumedPackages:true,estimatedCents:100};
      await apply(a,member,recommend,{entries:[{id:shopping.id,expected:shopping,expectedPlan:null,plan:advice}]});
      const saved=check(await a.client.from('normalized_shopping_recommendations').select('data').eq('household_id',h).eq('shopping_id',shopping.id).single(),'Read recommendation');
      assert(isDeepStrictEqual(saved.data,advice),'Recommendation changed.');
      const {receipt:hidden}=await apply(a,member,visibility,{id:'auto:'+f.hiddenStock.stockId,hidden:true,name:f.hiddenName,qty:3});
      assert(hidden.hidden===true,'Suggestion not hidden.');
      const {receipt:r,op}=await apply(a,member,restock,restockPayload(f));
      assert(r.status==='added','Restock request not added.');
      const item=await row(a,h,'restock:'+op),payload={mode:'check',shopping:item,expectedCheck:null,checked:true};
      const {receipt:c}=await apply(a,member,checkRestock,payload);
      assert(c.checked===true,'Restock check not saved.');
      const bad=randomUUID(),before=opCount(h);
      assert((await scoped(a,h,member,checkRestock,bad,payload)).error?.code==='PT409','Stale restock check accepted.');
      assert(boundCount(bad)==='0'&&markers()==='0'&&opCount(h)===before,'Stale check wrote receipt.');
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
    assert(isDeepStrictEqual(await rows(owner,h,'stock'),beforeStock)&&isDeepStrictEqual(await rows(owner,h,'purchase'),beforePurchases),'Shopping changed stock or expenses.');
    check(await direct(owner,other,shortages,randomUUID(),shortagePayload('other')),'Unmarked direct shortage');
    // Unmarked V2 must retain legacy alias compatibility, while marked V2 denies it.
    assert(check(await direct(owner,other,'add_restock_shopping_item',randomUUID(),restockPayload(o)),'Unmarked legacy restock').status==='added','Unmarked legacy compatibility broken.');
    check(await scoped(owner,other,om,promotion,randomUUID(),{id:o.promoId,revision:1,packages:2}),'Unmarked scoped promotion');
    assert(markers()==='0','Scope marker persisted.');
    assert((await owner.client.schema('squiroo_mutation').from('stock_scopes').select('*')).error,'Private scope registry exposed.');
  }catch(error){errors.push(error);}
  finally{
    for(const actor of ids.reverse()){
      try{check(await admin.auth.admin.deleteUser(actor),'Delete fictional account');}
      catch(error){errors.push(error);}
    }
  }
  if(errors.length)throw new AggregateError(errors,'Membership strict shopping boundary failed.');
}
