import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(ok,label)=>{if(!ok) throw new Error(label);};
const check=(r,label)=>{if(r.error) throw new Error(label+' ('+(r.error.code??r.error.status??'unknown')+').');return r.data;};
const denied=(r,label)=>assert(r.error?.code==='42501',label);
const id=v=>{assert(typeof v==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(v),'Invalid synthetic ID.');return v;};
const add='create_normalized_manual_stock',existing='create_existing_normalized_stock',edit='edit_normalized_stock',
  adjust='adjust_normalized_closed_stock',remove='delete_normalized_stock';
const names=[add,existing,edit,adjust,remove];

/** Verified disposable loopback stack only. No hosted flag or removal API. */
export async function testStockBoundary({target,sql,admin,runId}) {
  assert(process.env.CI==='true' && process.env.GITHUB_ACTIONS==='true' &&
    /^squiroo-v2-ci-\d+-\d+$/u.test(runId) && target.url==='http://127.0.0.1:54321' &&
    sql('select count(*) from auth.users')==='0' && sql('select count(*) from public.households')==='0' &&
    sql('select count(*) from squiroo_mutation.strict_stock_homes')==='0' && sql('select count(*) from squiroo_mutation.stock_scopes')==='0',
    'Empty ephemeral stock boundary required.');
  const ids=[], failures=[], prefix='e2e-stock-boundary-'+randomUUID();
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
  const boundCount=op=>sql("select count(*) from squiroo_mutation.operation_memberships where operation_id='"+op+"'");
  const records=async(a,h,kind)=>check(await a.client.from('household_items').select('id,data').eq('household_id',h).eq('kind',kind),'Read fixture '+kind);
  const row=async(a,h,item)=>check(await a.client.from('household_items').select('data').eq('household_id',h).eq('id',item).single(),'Read fixture row').data;
  const locations=async(a,h)=>{
    const rows=await records(a,h,'location');
    const pantry=rows.find(r=>r.data.type==='cabinet')?.id,fridge=rows.find(r=>r.data.type==='refrigerator')?.id;
    assert(pantry && fridge && pantry!==fridge,'Fixture pantry/fridge unavailable.');
    return {pantry,fridge};
  };
  const pack={stockUnit:'cans',packSize:400,packUnit:'g',closed:3,opened:0,openedRemaining:null,remainingEstimated:false,min:1,expiry:''};
  const create=(name,locationId)=>({...pack,name,ean:'',locationId,freezerLayoutId:null,freezerBoxId:null});
  const expected=async(a,h,stockId)=>{
    const stock=await row(a,h,stockId),product=await row(a,h,stock.productId);
    return {productId:stock.productId,locationId:stock.locationId,freezerBoxId:stock.freezerBoxId||null,
      name:product.name,stockUnit:product.stockUnit,packSize:product.packSize,packUnit:product.packUnit,
      closed:stock.closed,opened:stock.opened,min:stock.min,openedRemaining:stock.openedRemaining??null,
      remainingEstimated:stock.remainingEstimated??false,expiry:stock.expiry??'',notes:stock.notes??''};
  };
  try {
    const owner=await account('owner'),peer=await account('peer'),otherOwner=await account('other-owner');
    const h=await home(owner,'strict'),other=await home(otherOwner,'legacy');
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:h}),'Invitation').code;
    const otherInvite=check(await otherOwner.client.rpc('get_household_invitation',{p_household_id:other}),'Other invitation').code;
    check(await peer.client.rpc('join_household',{invite_code:invite}),'Join strict fixture');
    check(await owner.client.rpc('join_household',{invite_code:otherInvite}),'Join legacy fixture');
    const m=mid(h,owner),pm=mid(h,peer),otherMid=mid(other,owner);
    const {pantry,fridge}=await locations(owner,h);
    const otherPantry=(await locations(owner,other)).pantry;
    const oldOp=randomUUID(),oldPayload=create('Fictional prior stock',pantry);
    const old=check(await legacy(owner,h,add,oldOp,oldPayload),'Legacy before flag');
    assert(old.replayed===false,'Unexpected old replay.');
    // Strict flag exists only in this synthetic disposable household.
    sql("insert into squiroo_mutation.strict_stock_homes values ('"+h+"')");
    denied(await legacy(owner,h,add,oldOp,oldPayload),'Legacy receipt leaked at cutoff.');
    denied(await scoped(owner,h,m,add,oldOp,oldPayload),'Legacy receipt adopted.');
    denied(await scoped(owner,h,pm,add,randomUUID(),create('Foreign instance',pantry)),'Another membership accepted.');
    denied(await scoped(owner,h,otherMid,add,randomUUID(),create('Cross-household instance',pantry)),'Cross-household membership accepted.');
    const invalidOp=randomUUID();
    assert((await scoped(owner,h,m,add,invalidOp,{})).error?.code==='22023','Original validation was bypassed.');
    assert(markers()==='0' && boundCount(invalidOp)==='0' && opCount(h)===1,'Invalid call left data or binding.');

    const operations=[];
    async function apply(workflow,payload){
      const op=randomUUID(),before=opCount(h);
      denied(await legacy(owner,h,workflow,op,payload),'Direct new '+workflow+' allowed.');
      assert(opCount(h)===before && boundCount(op)==='0','Direct denial left a binding or receipt.');
      const receipt=check(await scoped(owner,h,m,workflow,op,payload),'Scoped '+workflow);
      assert(receipt.action===workflow && receipt.replayed===false,'Invalid scoped receipt for '+workflow);
      assert(opCount(h)===before+1 && markers()==='0' && boundCount(op)==='1','Scope did not close or bind the operation.');
      const replay=check(await scoped(owner,h,m,workflow,op,payload),'Scoped replay '+workflow);
      assert(replay.replayed===true && opCount(h)===before+1 && markers()==='0','Duplicate scoped operation.');
      denied(await legacy(owner,h,workflow,op,payload),'Legacy replay leaked '+workflow);
      denied(await scoped(peer,h,pm,workflow,op,payload),'Peer adopted completed operation '+workflow);
      operations.push({workflow,op,payload}); return receipt;
    }
    const first=await apply(add,create('Fictional scope stock',pantry));
    const stockId=first.stockId,productId=first.productId;
    assert((await row(owner,h,stockId)).closed===3,'Manual stock count changed.');
    const second=await apply(existing,{...pack,productId,locationId:fridge,closed:1,opened:1});
    assert(second.productId===productId && second.stockId!==stockId,'Existing placement created a new product or reused the first stock.');
    const original=await expected(owner,h,stockId);
    await apply(edit,{stockId,mode:'edit',expected:original,changes:{name:'Fictional renamed scope stock',closed:4,opened:0,openedRemaining:null,remainingEstimated:false,min:1,expiry:'',notes:'Fixture note'}});
    assert((await row(owner,h,productId)).name==='Fictional renamed scope stock' && (await row(owner,h,stockId)).closed===4 &&
      (await row(owner,h,second.stockId)).opened===1,'Edit affected incorrect placement or product.');
    await apply(edit,{stockId:second.stockId,mode:'consumeOpened',expected:await expected(owner,h,second.stockId),changes:null});
    assert((await row(owner,h,second.stockId)).opened===0,'Opened consumption unchanged.');
    assert((await apply(adjust,{stockId,delta:-1})).closed===3,'Scoped closed adjustment incorrect.');
    assert((await row(owner,h,stockId)).closed===3,'Scoped closed stock data changed incorrectly.');
    const conflictingOp=randomUUID();
    assert((await scoped(owner,h,m,edit,conflictingOp,{stockId,mode:'edit',expected:original,changes:{name:'Stale fixture edit',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:1,expiry:'',notes:''}})).error?.code==='PT409',
      'Stale stock edit unexpectedly accepted.');
    assert(boundCount(conflictingOp)==='0' && markers()==='0','Failed conflict left a binding or scope.');
    const deletion=await apply(remove,{stockId:second.stockId,expected:await expected(owner,h,second.stockId)});
    assert(deletion.stockId===second.stockId && deletion.quantity===1,'Delete receipt not exact.');
    assert(!(await records(owner,h,'stock')).some(r=>r.id===second.stockId) && (await row(owner,h,productId)).name==='Fictional renamed scope stock',
      'Delete changed retained shared product or left deleted stock.');
    assert(opCount(h)===1+operations.length,'Unexpected receipt count.');

    // Previously committed markers bind their transaction and must never
    // grant a later RPC (the separate pooled-backend test covers actual reuse).
    const {workflow,op,payload}=operations[0];
    sql("insert into squiroo_mutation.stock_scopes values ('"+h+"',pg_current_xact_id(),'"+owner.id+"','"+m+"','"+op+"','"+workflow+"')");
    denied(await legacy(owner,h,workflow,op,payload),'Stale committed marker allowed receipt.');
    sql("delete from squiroo_mutation.stock_scopes where household_id='"+h+"'");
    assert((await owner.client.schema('squiroo_mutation').from('stock_scopes').select('*')).error,'Private scope table exposed.');
    assert((await owner.client.schema('squiroo_mutation').rpc('run_stock_scope',{hid:h,mid:m,op,workflow_name:workflow,payload})).error,
      'Private helper exposed via Data API.');

    // Simulate retirement only of a verified fixture membership. A fresh
    // separate signin and rejoin gets a new identity, the old bearer does not.
    sql("begin; insert into squiroo_mutation.membership_retirements values ('"+h+"','"+peer.id+"','"+pm+"',clock_timestamp()); delete from public.household_members where household_id='"+h+"' and user_id='"+peer.id+"' and membership_id='"+pm+"'; commit");
    const fresh=await signIn(peer);
    check(await fresh.client.rpc('join_household',{invite_code:invite}),'Fresh peer rejoin');
    const newMid=mid(h,fresh);
    assert(newMid!==pm,'Retired membership reused.');
    for (const route of names){
      const attempt=randomUUID();
      denied(await legacy(peer,h,route,attempt,{}),'Readmitted old direct '+route+' accepted.');
      denied(await legacy(fresh,h,route,attempt,{}),'Fresh direct '+route+' bypassed scope.');
      denied(await scoped(peer,h,newMid,route,attempt,{}),'Old bearer used new membership for '+route);
      denied(await scoped(fresh,h,pm,route,attempt,{}),'Fresh bearer used retired membership for '+route);
      assert(boundCount(attempt)==='0','Denied old session left binding.');
    }
    check(await scoped(fresh,h,newMid,add,randomUUID(),create('Fresh peer scoped stock',pantry)),'Fresh peer exact scope');
    assert(markers()==='0','Fresh peer left a scope.');
    check(await legacy(owner,other,add,randomUUID(),create('Legacy other home',otherPantry)),'Legacy other home');
    check(await scoped(owner,other,otherMid,add,randomUUID(),create('Scoped other home',otherPantry)),'Scoped other home');
    assert(opCount(other)===2 && markers()==='0','Other home isolation failed.');
  } catch(error){failures.push(error);}
  finally{
    for(const a of ids.reverse()){
      try {check(await admin.auth.admin.deleteUser(a),'Delete fictional account');}
      catch(error){failures.push(error);}
    }
  }
  if(failures.length)throw new AggregateError(failures,'Membership strict stock boundary failed.');
}
