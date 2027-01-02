import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const assert=(condition,label)=>{if(!condition)throw new Error(label);};
const check=(result,label)=>{
  if(result.error)throw new Error(label+' failed ('+(result.error.code??result.error.status??'unknown')+').');
  return result.data;
};
const exact=(actual,expected,label)=>assert(isDeepStrictEqual(actual,expected),label);
const id=value=>{
  assert(typeof value==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value),'Invalid synthetic UUID.');
  return value;
};
const claims=session=>JSON.parse(Buffer.from(session.access_token.split('.')[1],'base64url').toString('utf8'));

// Explicit table/ordering inventory: a positive snapshot is required for
// EVERY row type. An empty table must never count as a successful denial.
const normalizedReads=Object.freeze({
  household_items:'id',
  household_food_budget:'household_id',
  active_promotions:'id',
  inventory_consumption_rules:'stock_id',
  normalized_catalog_offers:'product_id',
  normalized_shopping_recommendations:'shopping_id',
  normalized_expense_voids:'purchase_id',
  inventory_restock_episodes:'id'
});
const legacyReads=Object.freeze({household_data:'household_id'});

/** Test-only authenticated read matrix. The caller must be the verified empty
 * disposable CI stack. Uses real public RPCs for fixtures; direct database
 * writes are limited to synthetic retirement records, not an activation path. */
export async function testMembershipReadMatrix({target,sql,admin,runId}){
  if(process.env.CI!=='true'||process.env.GITHUB_ACTIONS!=='true'||
      !/^squiroo-v2-ci-\d+-\d+$/u.test(runId)||target.url!=='http://127.0.0.1:54321'||
      ['auth.users','auth.sessions','public.households','squiroo_mutation.membership_retirements',
        ...Object.keys(normalizedReads).map(name=>'public.'+name),'public.household_data']
        .some(table=>sql('select count(*) from '+table)!=='0')){
    throw new Error('Membership read matrix requires the verified empty ephemeral stack.');
  }
  const createdUsers=[],failures=[];
  const prefix='e2e-read-matrix-'+randomUUID();
  const client=()=>createClient(target.url,target.publishable,options);
  async function signIn(account){
    const c=client();
    const res=check(await c.auth.signInWithPassword({email:account.email,password:account.password}),'Fixture sign-in');
    assert(res.user.id===account.id,'Unexpected fixture actor.');
    return {client:c,sid:id(claims(res.session).session_id),session:res.session};
  }
  async function account(role){
    const email=prefix+'-'+role+'@example.com',password='E2e!'+randomUUID();
    const {user}=check(await admin.auth.admin.createUser({email,password,email_confirm:true}),'Create fictional user');
    const uid=id(user.id);
    createdUsers.push(uid);
    return {id:uid,email,password,...await signIn({id:uid,email,password})};
  }
  async function createHome(owner,suffix,version){
    const method=version===2?'create_normalized_household':'create_household';
    const hid=id(check(await owner.client.rpc(method,{household_name:prefix+'-'+suffix}),'Create fictional home'));
    const invite=check(await owner.client.rpc('get_household_invitation',{p_household_id:hid}),'Read fictional invite').code;
    assert(typeof invite==='string'&&invite.length>0,'Missing fixture invitation.');
    assert(check(await owner.client.rpc('get_household_storage_contract',{p_household_id:hid}),'Read fixture contract').version===version,'Fixture storage version mismatch.');
    return {hid,invite};
  }
  async function join(c,h){
    exact(check(await c.rpc('join_household',{invite_code:h.invite}),'Join fictional home'),h.hid,'Wrong fixture home joined.');
  }
  const membership=(h,a)=>id(sql("select membership_id from public.household_members where household_id='"+h.hid+"' and user_id='"+a.id+"'"));
  async function rpc(c,h,name,payload,operationId=randomUUID(),key='p_payload'){
    return check(await c.rpc(name,{p_household_id:h.hid,p_operation_id:operationId,[key]:payload}),'Seed '+name);
  }
  async function readRows(c,table,h,key){
    const rows=check(await c.from(table).select('*').eq('household_id',h.hid).order(key),'Read '+table);
    assert(Array.isArray(rows)&&rows.every(row=>row.household_id===h.hid),'Invalid household result for '+table+'.');
    return rows;
  }
  async function snapshot(c,h,tables){
    const result={};
    for(const [table,key] of Object.entries(tables)){
      result[table]=await readRows(c,table,h,key);
      assert(result[table].length>0,'Vacuous positive fixture: '+table+'.');
    }
    return result;
  }
  async function expectSnapshot(c,h,tables,expected,label){
    for(const [table,key] of Object.entries(tables)){
      exact(await readRows(c,table,h,key),expected[table],label+': '+table+'.');
    }
  }
  async function expectDenied(c,h,tables,label){
    for(const [table,key] of Object.entries(tables)){
      exact(await readRows(c,table,h,key),[],label+': '+table+'.');
    }
  }
  // Also exercise a broad query across both scopes: the denied home must
  // disappear without preventing this same session from reading its other home.
  async function expectOnlyOther(c,h,other,tables,expected,label){
    for(const [table,key] of Object.entries(tables)){
      const rows=check(await c.from(table).select('*').in('household_id',[h.hid,other.hid]).order(key),'Read mixed '+table);
      exact(rows,expected[table],label+': '+table+'.');
    }
  }
  async function seedNormalized(owner,h,suffix,today){
    const c=owner.client;
    const locations=check(await c.from('household_items').select('id,data').eq('household_id',h.hid).eq('kind','location'),'Fixture location query');
    const loc=locations.find(row=>row.data.type==='cabinet');
    assert(loc?.id,'Missing synthetic cabinet.');

    const stock=await rpc(c,h,'create_normalized_manual_stock',{
      name:prefix+' stock '+suffix,ean:'',locationId:loc.id,freezerLayoutId:null,freezerBoxId:null,stockUnit:'cans',
      packSize:400,packUnit:'g',closed:3,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''
    });
    const rule={startDate:today,quantity:1,interval:1,intervalUnit:'day',minimumStock:7,enabled:true,notificationsEnabled:true};
    check(await c.rpc('save_inventory_consumption_rule_checked',{p_household_id:h.hid,p_stock_id:stock.stockId,
      p_expected_unit:'cans',p_expected_revision:null,p_rule:rule}),'Seed rule');
    check(await c.rpc('reconcile_inventory_consumption',{p_household_id:h.hid}),'Seed active restock episode');

    const productId='product-'+randomUUID(),productName=prefix+' catalog '+suffix;
    const product={id:productId,name:productName,ean:'',categoryId:null,defaultLocationId:null,stockUnit:'packages',packSize:500,packUnit:'g'};
    const observedId=randomUUID(),shop='Fictional market '+suffix;
    const offer={usualCents:500,targetCents:200,observations:[{id:observedId,date:today,shop,amountCents:100,size:500,unit:'g'}]};
    await rpc(c,h,'mutate_normalized_catalog_offer',{id:productId,expectedProduct:null,expectedOffer:null,product,offer});
    const promoId=randomUUID();
    check(await c.rpc('save_active_promotion',{p_household_id:h.hid,p_id:promoId,p_expected_revision:0,
      p_data:{productId,shop,date:today,amountCents:125,size:500,unit:'g',validFrom:today,validUntil:today,source:'Fictional flyer',active:true}}),'Seed promotion');
    const manual=await rpc(c,h,'add_normalized_manual_shopping_item',{name:productName});
    const shopping=check(await c.from('household_items').select('data').eq('household_id',h.hid).eq('id',manual.shoppingId).single(),'Read fixture shopping').data;
    assert(shopping.id===manual.shoppingId && shopping.qty===1,'Unexpected shopping fixture.');
    const plan={shopping,productId,productName,shop,referenceId:observedId,purchaseId:null,observedOn:today,
      source:'catalog',packageSize:500,unit:'g',packages:1,amount:500,excess:0,required:500,assumedPackages:true,estimatedCents:100};
    await rpc(c,h,'set_normalized_shopping_recommendations',{entries:[{id:shopping.id,expected:shopping,expectedPlan:null,plan}]});

    const purchaseId=randomUUID(),purchasedProduct='product-'+randomUUID(),name=prefix+' receipt '+suffix;
    await rpc(c,h,'register_normalized_purchase',{
      id:purchaseId,date:today,store:shop,retailerId:'retailer-'+randomUUID(),createRetailer:true,
      currency:'EUR',totalCents:396,couponCents:0,
      newProducts:[{id:purchasedProduct,name,categoryId:null,ean:'',stockUnit:'packages'}],
      lines:[{id:'line-1',description:name,productId:purchasedProduct,locationId:loc.id,packageCount:4,
        packSize:1,packUnit:'pieces',amountCents:396,onOffer:null}]
    },purchaseId,'p_purchase');
    const purchases=check(await c.from('household_items').select('data').eq('household_id',h.hid).eq('kind','purchase'),'Read fixture purchase');
    assert(purchases.length===1 && purchases[0].data.totalCents===396,'Unexpected purchase fixture.');
    const purchase=purchases[0].data;
    await rpc(c,h,'void_normalized_expense',{id:purchase.id,expected:purchase,stockAdjustments:[]});

    const budget={monthly:{[today.slice(0,7)]:suffix==='retired'?1100:2200},mealCents:500,basket:[],waste:[]};
    check(await c.rpc('save_household_food_budget',{p_household_id:h.hid,p_expected_revision:0,p_settings:budget}),'Seed budget');
    const baseline=await snapshot(c,h,normalizedReads);
    for(const [table,column,identifier] of [
      ['household_items','id',stock.stockId],['household_items','id',productId],['household_items','id',shopping.id],
      ['household_items','id',purchase.id],['active_promotions','id',promoId],['inventory_consumption_rules','stock_id',stock.stockId],
      ['normalized_catalog_offers','product_id',productId],['normalized_shopping_recommendations','shopping_id',shopping.id],
      ['normalized_expense_voids','purchase_id',purchase.id],['inventory_restock_episodes','stock_id',stock.stockId]
    ])assert(baseline[table].some(row=>row[column]===identifier),'Missing exact fixture in '+table+'.');
    exact(baseline.household_food_budget[0].settings.monthly,budget.monthly,'Missing exact budget fixture.');
    return baseline;
  }

  async function seedLegacy(owner,h,suffix){
    const fixture={fixture:prefix+' legacy '+suffix};
    const updated=check(await owner.client.from('household_data').update({data:fixture}).eq('household_id',h.hid).select('data'),'Seed legacy archive');
    assert(updated.length===1,'Legacy archive update was vacuous.');
    exact(updated[0].data,fixture,'Wrong legacy archive written.');
    return snapshot(owner.client,h,legacyReads);
  }

  try {
    const owner=await account('owner'),otherOwner=await account('other-owner'),peer=await account('member');
    const old2=await signIn(peer);
    assert(old2.sid!==peer.sid,'Separate old login reused session.');
    // Normalized setup is only allowed before the account has memberships.
    const home=await createHome(owner,'normalized-retired',2),other=await createHome(otherOwner,'normalized-other',2);
    const legacy=await createHome(owner,'legacy-retired',1),legacyOther=await createHome(otherOwner,'legacy-other',1);
    for(const h of [home,other,legacy,legacyOther])await join(peer.client,h);
    const retiredIds=[membership(home,peer),membership(legacy,peer)];
    const otherIds=[membership(other,peer),membership(legacyOther,peer)];
    const today=sql("select (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date");
    assert(/^\d{4}-\d{2}-\d{2}$/u.test(today),'Invalid fixture date.');
    const homeRows=await seedNormalized(owner,home,'retired',today);
    const otherRows=await seedNormalized(otherOwner,other,'other',today);
    const legacyRows=await seedLegacy(owner,legacy,'retired'),legacyOtherRows=await seedLegacy(otherOwner,legacyOther,'other');
    const pairs=[
      {h:home,other,tables:normalizedReads,baseline:homeRows,unrelated:otherRows},
      {h:legacy,other:legacyOther,tables:legacyReads,baseline:legacyRows,unrelated:legacyOtherRows}
    ];
    // Both old devices can read the exact nonempty rows before retirement.
    for(const old of [peer.client,old2.client]){
      for(const pair of pairs){
        await expectSnapshot(old,pair.h,pair.tables,pair.baseline,'Old before retirement');
        await expectSnapshot(old,pair.other,pair.tables,pair.unrelated,'Other before retirement');
      }
    }

    // Write only the exact synthetic membership retirements. No production
    // API/activation is implemented, and no existing household is modified.
    sql('begin; '+[home,legacy].map((h,i)=>
      "insert into squiroo_mutation.membership_retirements values ('"+h.hid+"','"+peer.id+"','"+retiredIds[i]+"',clock_timestamp());"+
      "delete from public.household_members where household_id='"+h.hid+"' and user_id='"+peer.id+"' and membership_id='"+retiredIds[i]+"';"
    ).join(' ')+' commit;');
    for(let i=0;i<retiredIds.length;i++){
      assert(sql("select count(*) from public.household_members where membership_id='"+retiredIds[i]+"'")==='0','Fixture retirement failed.');
    }
    for(const old of [peer.client,old2.client]){
      for(const pair of pairs){
        await expectDenied(old,pair.h,pair.tables,'Old while retired');
        await expectOnlyOther(old,pair.h,pair.other,pair.tables,pair.unrelated,'Other scope while retired');
        const result=await old.rpc('join_household',{invite_code:pair.h.invite});
        assert(result.error?.code==='42501','Old session rejoined retired fixture.');
      }
    }

    const fresh=await signIn(peer);
    assert(fresh.sid!==peer.sid&&fresh.sid!==old2.sid,'Fresh login used retired session.');
    for(const [i,pair] of pairs.entries()){
      await join(fresh.client,pair.h);
      assert(membership(pair.h,peer)!==retiredIds[i],'Readmission reused retired membership.');
      assert(membership(pair.other,peer)===otherIds[i],'Unrelated membership changed.');
      await expectSnapshot(fresh.client,pair.h,pair.tables,pair.baseline,'Fresh after readmission');
      await expectSnapshot(fresh.client,pair.other,pair.tables,pair.unrelated,'Fresh other home');
    }
    const refreshed=check(await old2.client.auth.refreshSession(),'Refresh old fixture session');
    assert(claims(refreshed.session).session_id===old2.sid,'Refresh changed old session identity.');
    for(const old of [peer.client,old2.client]){
      for(const pair of pairs){
        await expectDenied(old,pair.h,pair.tables,'Old after readmission');
        await expectOnlyOther(old,pair.h,pair.other,pair.tables,pair.unrelated,'Other scope after readmission');
      }
    }
    // Sign-out is explicitly proven on the rejoined session using its real
    // captured bearer; never use the SDK's now-anonymous session for this check.
    const bearer=fresh.session.access_token;
    check(await fresh.client.auth.signOut({scope:'local'}),'Sign out fresh fixture session');
    const signedOut=createClient(target.url,target.publishable,{...options,global:{headers:{Authorization:'Bearer '+bearer}}});
    for(const pair of pairs){
      await expectDenied(signedOut,pair.h,pair.tables,'Signed-out rejoined bearer');
      await expectOnlyOther(peer.client,pair.h,pair.other,pair.tables,pair.unrelated,'Old unrelated scope after sign-out');
    }
    // Owners still see the exact originally seeded rows: no data was removed
    // to manufacture a successful old-session denial.
    await expectSnapshot(owner.client,home,normalizedReads,homeRows,'Owner after retirement');
    await expectSnapshot(owner.client,legacy,legacyReads,legacyRows,'Legacy owner after retirement');
    await expectSnapshot(otherOwner.client,other,normalizedReads,otherRows,'Other owner after retirement');
    await expectSnapshot(otherOwner.client,legacyOther,legacyReads,legacyOtherRows,'Other legacy owner after retirement');
  }catch(error){failures.push(error);}
  finally{
    for(const uid of createdUsers.reverse()){
      try{check(await admin.auth.admin.deleteUser(uid),'Delete fictional account');}
      catch(error){failures.push(error);}
    }
  }
  if(failures.length)throw new AggregateError(failures,'Membership read matrix failed.');
}
