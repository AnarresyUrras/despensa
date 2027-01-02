import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok) throw new Error(label);};
const check=(r,label)=>{if(r.error) throw new Error(label+' ('+(r.error.code??r.error.status??'unknown')+').');return r.data;};
const denied=(r,label)=>assert(r.error?.code==='42501',label);
const id=v=>{assert(typeof v==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(v),'Invalid synthetic ID.');return v;};
const pantryMove='move_normalized_pantry_stock', freezerMove='move_normalized_stock_to_freezer';
const add='create_normalized_manual_stock';

/** Verified disposable loopback stack only. No hosted flag or removal API. */
export async function testStockTransferBoundary({target,sql,admin,runId}) {
  assert(process.env.CI==='true' && process.env.GITHUB_ACTIONS==='true' &&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId) && target.url==='http://127.0.0.1:54321' &&
    sql('select count(*) from auth.users')==='0' && sql('select count(*) from public.households')==='0' &&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0' && sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral transfer boundary required.');
  const ids=[], failures=[], prefix='e2e-transfer-boundary-'+randomUUID();
  async function signIn(a) {
    const client=createClient(target.url,target.publishable,options);
    assert(check(await client.auth.signInWithPassword({email:a.email,password:a.password}),'Fixture login').user.id===a.id,'Fixture actor mismatch.');
    return {...a,client};
  }
  async function account(suffix) {
    const email=prefix+'-'+suffix+'@example.com', password='E2e!'+randomUUID();
    const {user}=check(await admin.auth.admin.createUser({email,password,email_confirm:true}),'Create fictional user');
    ids.push(id(user.id));
    return signIn({id:user.id,email,password});
  }
  const home=async(a,suffix)=>id(check(await a.client.rpc('create_normalized_household',{household_name:prefix+'-'+suffix}),'Create fictional home'));
  const mid=(h,a)=>id(sql("select membership_id from public.household_members where household_id='"+h+"' and user_id='"+a.id+"'"));
  const legacy=(a,h,workflow,op,payload)=>a.client.rpc(workflow,{p_household_id:h,p_operation_id:op,p_payload:payload});
  const scoped=(a,h,m,workflow,op,payload)=>a.client.rpc('run_membership_inventory_workflow',{
    p_household_id:h,p_membership_id:m,p_workflow:workflow,p_operation_id:op,p_payload:payload});
  const markers=()=>sql('select count(*) from squiroo_mutation.stock_scopes');
  const opCount=h=>Number(sql("select count(*) from public.inventory_operations where household_id='"+h+"'"));
  const boundCount=op=>sql("select count(*) from squiroo_mutation.operation_memberships where operation_id='"+id(op)+"'");
  const records=async(a,h,kind)=>check(await a.client.from('household_items').select('id,data').eq('household_id',h).eq('kind',kind),'Read fixture '+kind);
  const row=async(a,h,item)=>check(await a.client.from('household_items').select('data').eq('household_id',h).eq('id',item).single(),'Read fixture row').data;
  const locations=async(a,h)=>{
    const rows=await records(a,h,'location');
    const pantry=rows.find(r=>r.data.type==='cabinet')?.id,fridge=rows.find(r=>r.data.type==='refrigerator')?.id;
    assert(pantry && fridge && pantry!==fridge,'Fixture pantry/fridge unavailable.');
    return {pantry,fridge};
  };
  const pack={stockUnit:'packages',packSize:400,packUnit:'g',closed:3,opened:2,openedRemaining:500,remainingEstimated:true,min:0,expiry:''};
  const create=(name,locationId)=>({...pack,name,ean:'',locationId,freezerLayoutId:null,freezerBoxId:null});
  const stock=async(a,h,loc,name)=>check(await legacy(a,h,add,randomUUID(),create(name,loc)),'Prepare stock');
  const expected=async(a,h,stockId)=>{
    const stock=await row(a,h,stockId),product=await row(a,h,stock.productId);
    return {productId:stock.productId,locationId:stock.locationId,freezerBoxId:stock.freezerBoxId||null,
      name:product.name,stockUnit:product.stockUnit,packSize:product.packSize,packUnit:product.packUnit,
      closed:stock.closed,opened:stock.opened,min:stock.min,openedRemaining:stock.openedRemaining??null,
      remainingEstimated:stock.remainingEstimated??false,expiry:stock.expiry??'',notes:stock.notes??''};
  };
  const pantryPayload=async(a,h,stockId,loc,portion={})=>({stockId,expected:await expected(a,h,stockId),locationId:loc,destination:null,
    closed:1,opened:1,openedRemaining:200,...portion});
  const layout=async(a,h)=>{
    const lid='freezer-layout:'+randomUUID(),next={id:lid,name:'Fictional freezer',levels:1,rows:1,columns:2,
      compartments:[0,1].map(column=>({id:'freezer-box:'+randomUUID(),name:'Fixture box '+column,level:0,row:0,column}))};
    check(await legacy(a,h,'mutate_normalized_freezer_layout',randomUUID(),{id:lid,expectedLayouts:(await records(a,h,'freezer_layout')).map(r=>r.data),next}),'Prepare freezer layout');
    return next;
  };
  const freezerPayload=async(a,h,stockId,freezer,column=0)=>{
    const s=await row(a,h,stockId);
    return {stockId,freezerLayoutId:freezer.id,freezerBoxId:freezer.compartments[column].id,
      expectedLocationId:s.locationId,expectedFreezerBoxId:s.freezerBoxId||null};
  };
  try {
    const owner=await account('owner'),peer=await account('peer'),otherOwner=await account('other-owner');
    const h=await home(owner,'strict'),other=await home(otherOwner,'legacy');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    const otherInvite=check(await otherOwner.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join strict fixture');
    check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join legacy fixture');
    const m=mid(h,owner),pm=mid(h,peer),otherMid=mid(other,owner);
    const {pantry,fridge}=await locations(owner,h),otherPlaces=await locations(owner,other);
    const freezer=await layout(owner,h),otherFreezer=await layout(owner,other);
    const oldPantry=await stock(owner,h,pantry,'Fictional prior pantry');
    const oldFreezer=await stock(owner,h,pantry,'Fictional prior freezer');
    const freshPantry=await stock(owner,h,pantry,'Fictional new pantry');
    const freshFreezer=await stock(owner,h,pantry,'Fictional new freezer');
    const oldOps=[{workflow:pantryMove,op:randomUUID(),payload:await pantryPayload(owner,h,oldPantry.stockId,fridge)},
      {workflow:freezerMove,op:randomUUID(),payload:await freezerPayload(owner,h,oldFreezer.stockId,freezer)}];
    for (const {workflow,op,payload} of oldOps){
      const receipt=check(await legacy(owner,h,workflow,op,payload),'Legacy before cutoff '+workflow);
      assert(receipt.action===workflow && receipt.replayed===false,'Unexpected old receipt.');
    }
    const beforeCutoff=opCount(h);
    sql("insert into squiroo_mutation.strict_stock_homes values ('"+h+"')");
    for(const {workflow,op,payload} of oldOps){
      denied(await legacy(owner,h,workflow,op,payload),'Legacy receipt leaked at cutoff '+workflow);
      denied(await scoped(owner,h,m,workflow,op,payload),'Legacy receipt adopted '+workflow);
      assert(boundCount(op)==='0','Legacy receipt bound '+workflow);
    }
    assert(opCount(h)===beforeCutoff && markers()==='0','Cutoff replay changed receipts or markers.');

    const operations=[];
    async function apply(a,member,workflow,payload){
      const op=randomUUID(),before=opCount(h);
      denied(await legacy(a,h,workflow,op,payload),'Valid direct '+workflow+' allowed.');
      assert(opCount(h)===before && boundCount(op)==='0','Direct denial left a binding or receipt.');
      const receipt=check(await scoped(a,h,member,workflow,op,payload),'Scoped '+workflow);
      assert(receipt.action===workflow && receipt.replayed===false,'Invalid scoped receipt for '+workflow);
      assert(opCount(h)===before+1 && markers()==='0' && boundCount(op)==='1','Scope did not close or bind the operation.');
      const replay=check(await scoped(a,h,member,workflow,op,payload),'Scoped replay '+workflow);
      assert(isDeepStrictEqual(replay,{...receipt,replayed:true}) && opCount(h)===before+1 && markers()==='0','Duplicate scoped operation.');
      denied(await legacy(a,h,workflow,op,payload),'Legacy replay leaked '+workflow);
      operations.push({workflow,op,payload}); return receipt;
    }
    const failed=async(workflow,payload,code)=>{
      const attempt=randomUUID(),before=opCount(h);
      assert((await scoped(owner,h,m,workflow,attempt,payload)).error?.code===code,'Unchanged validation failed '+workflow);
      assert(boundCount(attempt)==='0' && markers()==='0' && opCount(h)===before,'Failed scope left a binding or receipt.');
      return attempt;
    };
    const pantryRequest=await pantryPayload(owner,h,freshPantry.stockId,fridge);
    const freezerRequest=await freezerPayload(owner,h,freshFreezer.stockId,freezer);
    const priorProduct=await row(owner,h,freshPantry.productId), priorFreezerProduct=await row(owner,h,freshFreezer.productId);
    const priorFreezerStock=await row(owner,h,freshFreezer.stockId);
    for(const [workflow,payload] of [[pantryMove,pantryRequest],[freezerMove,freezerRequest]]){
      denied(await scoped(owner,h,pm,workflow,randomUUID(),payload),'Another membership accepted.');
      denied(await scoped(owner,h,otherMid,workflow,randomUUID(),payload),'Cross-household membership accepted.');
      await failed(workflow,{},'22023');
    }
    await failed(pantryMove,{...pantryRequest,openedRemaining:10},'22023');
    const split=await apply(owner,m,pantryMove,pantryRequest);
    const source=await row(owner,h,freshPantry.stockId),dest=await row(owner,h,split.destinationStockId);
    assert(source.closed===2 && source.opened===1 && source.openedRemaining===300 && source.locationId===pantry &&
      dest.closed===1 && dest.opened===1 && dest.openedRemaining===200 && dest.locationId===fridge &&
      source.productId===dest.productId && isDeepStrictEqual(await row(owner,h,freshPantry.productId),priorProduct),'Pantry split changed quantities, product or destination.');
    await failed(pantryMove,pantryRequest,'PT409');
    await failed(freezerMove,{...freezerRequest,freezerLayoutId:otherFreezer.id,freezerBoxId:otherFreezer.compartments[0].id},'PT409');
    const placed=await apply(owner,m,freezerMove,freezerRequest);
    assert(placed.stockId===freshFreezer.stockId && placed.freezerBoxId===freezerRequest.freezerBoxId &&
      isDeepStrictEqual(await row(owner,h,freshFreezer.stockId),{...priorFreezerStock,freezerBoxId:placed.freezerBoxId,locationId:placed.locationId}) &&
      isDeepStrictEqual(await row(owner,h,freshFreezer.productId),priorFreezerProduct) &&
      (await records(owner,h,'stock')).filter(r=>r.data.productId===freshFreezer.productId).length===1,'Freezer placement changed quantity or product identity.');
    const staleBox={...freezerRequest,freezerBoxId:freezer.compartments[1].id};
    const failedOp=await failed(freezerMove,staleBox,'PT409');
    const nextBox=await freezerPayload(owner,h,freshFreezer.stockId,freezer,1);
    const retry=check(await scoped(owner,h,m,freezerMove,failedOp,nextBox),'Fresh retry after rolled-back stale placement');
    assert(retry.replayed===false && boundCount(failedOp)==='1' && markers()==='0','Successful retry after failed scope did not bind.');
    assert((await row(owner,h,freshFreezer.stockId)).freezerBoxId===nextBox.freezerBoxId,'Fresh box move failed.');
    const firstPlacement=operations.find(r=>r.workflow===freezerMove);
    assert(check(await scoped(owner,h,m,freezerMove,firstPlacement.op,firstPlacement.payload),'Replay earlier freezer move').replayed===true &&
      (await row(owner,h,freshFreezer.stockId)).freezerBoxId===nextBox.freezerBoxId,'Replay undid a more recent box move.');
    for (const {workflow,op,payload} of operations){
      denied(await scoped(peer,h,pm,workflow,op,payload),'Peer adopted completed operation '+workflow);
      const changed=workflow===pantryMove?{...payload,closed:2}:{...payload,freezerBoxId:nextBox.freezerBoxId};
      assert((await scoped(owner,h,m,workflow,op,changed)).error?.code==='22023','Changed replay accepted '+workflow);
      sql("insert into squiroo_mutation.stock_scopes values ('"+h+"',pg_current_xact_id(),'"+owner.id+"','"+m+"','"+op+"','"+workflow+"')");
      denied(await legacy(owner,h,workflow,op,payload),'Stale committed marker allowed receipt '+workflow);
      sql("delete from squiroo_mutation.stock_scopes where household_id='"+h+"'");
    }
    assert((await owner.client.schema('squiroo_mutation').from('stock_scopes').select('*')).error,'Private scope table exposed.');
    assert((await owner.client.schema('squiroo_mutation').rpc('run_stock_scope',{hid:h,mid:m,op:operations[0].op,workflow_name:pantryMove,payload:pantryRequest})).error,
      'Private helper exposed via Data API.');

    // Retirement is simulated only for the verified fictional peer. Use actual
    // current, retired, and freshly signed-in JWTs with viable move payloads.
    const freshSplit=await pantryPayload(owner,h,split.destinationStockId,pantry,{destination:{stockId:freshPantry.stockId,
      expected:await expected(owner,h,freshPantry.stockId)}});
    const freshPlacement=await freezerPayload(owner,h,freshFreezer.stockId,freezer,0);
    sql("begin; insert into squiroo_mutation.membership_retirements values ('"+h+"','"+peer.id+"','"+pm+"',clock_timestamp()); delete from public.household_members where household_id='"+h+"' and user_id='"+peer.id+"' and membership_id='"+pm+"'; commit");
    const fresh=await signIn(peer);
    check(await fresh.client.rpc('join_household',{invite_code:invite}),'Fresh peer rejoin');
    const newMid=mid(h,fresh);
    assert(newMid!==pm,'Retired membership reused.');
    for (const [workflow,payload] of [[pantryMove,freshSplit],[freezerMove,freshPlacement]]){
      const attempt=randomUUID(),before=opCount(h);
      denied(await legacy(peer,h,workflow,attempt,payload),'Readmitted old direct '+workflow+' accepted.');
      denied(await legacy(fresh,h,workflow,attempt,payload),'Fresh valid direct '+workflow+' bypassed scope.');
      denied(await scoped(peer,h,newMid,workflow,attempt,payload),'Old bearer used new membership for '+workflow);
      denied(await scoped(fresh,h,pm,workflow,attempt,payload),'Fresh bearer used retired membership for '+workflow);
      assert(boundCount(attempt)==='0' && opCount(h)===before,'Denied old session left binding/receipt.');
      await apply(fresh,newMid,workflow,payload);
    }
    const combined=await row(fresh,h,freshPantry.stockId);
    assert(combined.closed===3 && combined.opened===2 && combined.openedRemaining===500 &&
      !(await records(fresh,h,'stock')).some(r=>r.id===split.destinationStockId) &&
      (await row(fresh,h,freshFreezer.stockId)).freezerBoxId===freshPlacement.freezerBoxId && markers()==='0','Fresh peer did not preserve stock / placement.');
    // Unmarked home keeps both original direct methods and typed scoped route.
    const otherStock=await stock(owner,other,otherPlaces.pantry,'Other fictional stock');
    const oldOtherMove=await pantryPayload(owner,other,otherStock.stockId,otherPlaces.fridge,{closed:3,opened:2,openedRemaining:500});
    const moved=check(await legacy(owner,other,pantryMove,randomUUID(),oldOtherMove),'Unmarked direct pantry relocation');
    assert(moved.destinationStockId===otherStock.stockId,'Unmarked pantry changed identity.');
    const back=await pantryPayload(owner,other,otherStock.stockId,otherPlaces.pantry,{closed:3,opened:2,openedRemaining:500});
    const scopedOther=check(await scoped(owner,other,otherMid,pantryMove,randomUUID(),back),'Unmarked scoped pantry relocation');
    assert(scopedOther.destinationStockId===otherStock.stockId && (await row(owner,other,otherStock.stockId)).locationId===otherPlaces.pantry,'Unmarked scoped pantry relocation failed.');
    const otherRequest=await freezerPayload(owner,other,otherStock.stockId,otherFreezer);
    check(await legacy(owner,other,freezerMove,randomUUID(),otherRequest),'Unmarked direct freezer placement');
    const otherNext=await freezerPayload(owner,other,otherStock.stockId,otherFreezer,1);
    check(await scoped(owner,other,otherMid,freezerMove,randomUUID(),otherNext),'Unmarked scoped freezer placement');
    const otherMoved=await row(owner,other,otherStock.stockId);
    assert(otherMoved.freezerBoxId===otherNext.freezerBoxId && otherMoved.closed===3 && otherMoved.opened===2 && otherMoved.openedRemaining===500 && markers()==='0','Other home isolation failed.');
  } catch(error){failures.push(error);}
  finally{
    for(const a of ids.reverse()){
      try {check(await admin.auth.admin.deleteUser(a),'Delete fictional account');}
      catch(error){failures.push(error);}
    }
  }
  if(failures.length)throw new AggregateError(failures,'Membership strict stock transfer boundary failed.');
}
