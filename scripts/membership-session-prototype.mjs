import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const fixtureImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

// The remaining 32 directly defined normalized routes (not the 4 aliases).
const directNormalizedRoutes=Object.freeze([
  'add_normalized_recipe_shortages',
  'add_promotion_to_shopping',
  'adjust_normalized_closed_stock',
  'adjust_normalized_freezer_portion',
  'assign_normalized_recipe_stock',
  'clear_normalized_freezer_batch',
  'clear_normalized_meal_plan_history',
  'complete_normalized_dated_meal_plan',
  'confirm_normalized_recipe_purchase',
  'correct_normalized_purchase_packages',
  'create_existing_normalized_stock',
  'create_normalized_freezer_batch',
  'create_normalized_manual_stock',
  'delete_normalized_stock',
  'edit_normalized_freezer_ingredient',
  'edit_normalized_stock',
  'manage_normalized_pantry_location',
  'move_normalized_pantry_stock',
  'move_normalized_stock_to_freezer',
  'mutate_normalized_catalog_offer',
  'mutate_normalized_freezer_layout',
  'mutate_normalized_recipe',
  'mutate_normalized_restock_shopping_item',
  'register_normalized_purchase',
  'save_normalized_kitchen_layout',
  'save_normalized_kitchen_layout_with_locations',
  'set_normalized_cooking_slot',
  'set_normalized_dated_meal_plan',
  'set_normalized_shopping_recommendations',
  'set_normalized_shopping_suggestion_visibility',
  'transfer_normalized_freezer_portions',
  'void_normalized_expense'
]);
// All callable legacy workflow paths and the four normalized SQL aliases.
const legacyAliasRoutes=Object.freeze([
  'add_catalog_stock',
  'add_restock_shopping_item',
  'complete_cooking',
  'complete_cooking_with_compartment',
  'complete_cooking_with_destination',
  'complete_cooking_with_yield',
  'create_cooked_meal',
  'create_freezer_stock',
  'create_stock',
  'delete_inventory_item',
  'edit_inventory_item',
  'recook_meal',
  'recook_meal_with_compartment',
  'recook_meal_with_destination',
  'recook_meal_with_yield',
  'register_purchase',
  'rename_pantry_location',
  'set_shopping_done',
  'transfer_meal_portions',
  'complete_normalized_cooking',
  'recook_normalized_meal',
  'rename_normalized_pantry_location',
  'add_normalized_restock_shopping_item',
  'apply_household_mutation',
  'complete_outbox_meal_plan',
  'confirm_shopping_purchase',
  'confirm_reviewed_shopping_purchase',
  'register_receipt_purchase',
  'register_reviewed_receipt_purchase',
  'save_kitchen_layout'
]);
async function denyLegacyAliasRoutes(client,home){
  for(const name of legacyAliasRoutes){
    // Satisfy the old destination/compartment wrapper shape so the call
    // reaches the protected shared business routine, not input validation.
    const params={p_household_id:home.hid,p_operation_id:randomUUID(),
      p_payload:{freezerLayoutId:'fictional-layout',freezerBoxId:'fictional-box'}};
    denied(await client.rpc(name,params),'Old session reached legacy/alias definer: '+name);
  }
  denied(await client.rpc('adjust_inventory_quantity',{p_household_id:home.hid,p_operation_id:randomUUID(),p_item_id:'fictional',
    p_quantity:'closed',p_delta:1}),'Old session reached legacy adjustment.');
  denied(await client.rpc('complete_meal_plan',{p_household_id:home.hid,p_plan_id:'fictional'}),'Old session reached legacy meal plan.');
}
async function denyDirectNormalizedRoutes(client,home) {
  for(const name of directNormalizedRoutes){
    const args={p_household_id:home.hid,p_operation_id:randomUUID(),[name==='register_normalized_purchase'?'p_purchase':'p_payload']:{}};
    denied(await client.rpc(name,args),'Old session reached original definer: '+name);
  }
}

const requireMatch = (value) => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value)) {
    throw new Error('Invalid synthetic fixture identifier.');
  }
  return value;
};
const check = (res, label) => {
  if (res.error) throw new Error(label + ' failed (' + (res.error.code ?? res.error.status ?? 'unknown') + ').');
  return res.data;
};
const assert = (condition, label) => { if (!condition) throw new Error(label); };
const denied = (result, label) => assert(result.error?.code === '42501', label);
const claims = session => JSON.parse(Buffer.from(session.access_token.split('.')[1], 'base64url').toString('utf8'));

// Legacy paths deliberately remain compatible with current members. Test the
// actual Storage HTTP routes, not just SQL grants or the scoped upload helper.
// A DELETE can succeed with zero rows under RLS, so prove file bytes survive.
// Signed links already issued before removal have their own expiration: this
// only checks *new* signed-upload issuance, not revocation of existing links.
async function verifyLegacyStorage({ actor, observer, home, sql, allowed, phase }) {
  const bucket = actor.storage.from('household-files');
  const witness = observer.storage.from('household-files');
  const paths = [];
  const path = () => {
    const name = requireMatch(home.hid)+'/recipes/'+randomUUID()+'.png';
    paths.push(name);
    return name;
  };
  const source = path(), direct = path(), copied = path(), moved = path(), signed = path();
  const writeOptions = {contentType:'image/png'};
  const count = name => sql("select count(*) from storage.objects where bucket_id='household-files' and name='"+name+"'");
  const absent = name => assert(count(name)==='0',phase+': unexpected object created.');
  const intact = async name => {
    assert(count(name)==='1',phase+': expected object missing.');
    const file = check(await witness.download(name),phase+': observer reads fixture');
    assert(Buffer.from(await file.arrayBuffer()).equals(fixtureImage),phase+': fixture bytes changed.');
  };
  const expect = (result,label) => {
    if (allowed) return check(result,phase+': '+label);
    assert(result.error && !result.data,phase+': old session allowed '+label+'.');
  };
  const failures = [];
  try {
    check(await witness.upload(source,fixtureImage,writeOptions), phase+': seed legacy source');
    await intact(source);
    for (const name of [direct,copied,moved,signed]) absent(name);
    expect(await bucket.upload(direct,fixtureImage,writeOptions),'legacy upload');
    if (allowed) await intact(direct); else absent(direct);
    // An existing object exercises UPDATE rather than INSERT; the attempt to
    // overwrite it is a separate access route from creating a new file.
    expect(await bucket.update(source,fixtureImage,writeOptions),'legacy update');
    await intact(source);
    expect(await bucket.upload(source,fixtureImage,{...writeOptions,upsert:true}),'legacy upsert');
    await intact(source);
    expect(await bucket.copy(source,copied),'legacy copy');
    if (allowed) await intact(copied); else absent(copied);
    await intact(source);
    expect(await bucket.move(source,moved),'legacy move');
    if (allowed) {
      absent(source);
      await intact(moved);
    } else {
      absent(moved);
      await intact(source);
    }
    const issuance=await bucket.createSignedUploadUrl(signed);
    const issued=expect(issuance,'legacy signed upload issuance');
    absent(signed);
    if (allowed) {
      assert(issued.path===signed && !!issued.token, phase+': signed-upload token missing.');
      check(await bucket.uploadToSignedUrl(signed,issued.token,fixtureImage,writeOptions),phase+': consume signed upload');
      await intact(signed);
    }
    const deleteTarget=allowed?moved:source;
    const removal=await bucket.remove([deleteTarget]);
    if (allowed) {
      check(removal,phase+': legacy delete');
      absent(deleteTarget);
    } else {
      assert(removal.error || (Array.isArray(removal.data) && removal.data.length===0),phase+': old session removed a file.');
      await intact(deleteTarget);
    }
  } catch (error) { failures.push(error); }
  finally {
    try {
      // Delete only the exact random paths minted by this invocation, using a
      // still-authorized household account, even after an unexpected write.
      const remaining=paths.filter(name=>count(name)!=='0');
      if (remaining.length) check(await witness.remove(remaining),phase+': cleanup fixture files');
      for (const name of paths) absent(name);
    } catch (error) { failures.push(error); }
  }
  if (failures.length) throw new AggregateError(failures,phase+': legacy Storage matrix failed.');
}

// A permitted source must not authorize a retired destination, and vice
// versa. Test both directions because the service checks copy/move separately.
async function verifyCrossHomeStorage({ actor, from, to, observerFrom, observerTo, sql, allowed, phase }) {
  const bucket=actor.storage.from('household-files');
  const sourceBucket=observerFrom.storage.from('household-files');
  const targetBucket=observerTo.storage.from('household-files');
  const source=requireMatch(from.hid)+'/recipes/'+randomUUID()+'.png';
  const copied=requireMatch(to.hid)+'/recipes/'+randomUUID()+'.png';
  const moved=requireMatch(to.hid)+'/recipes/'+randomUUID()+'.png';
  const exists=name=>sql("select count(*) from storage.objects where bucket_id='household-files' and name='"+name+"'")==='1';
  const intact=async (witness,name)=>{
    assert(exists(name),phase+': missing fixture.');
    const file=check(await witness.download(name),phase+': verify actual file');
    assert(Buffer.from(await file.arrayBuffer()).equals(fixtureImage),phase+': corrupted fixture.');
  };
  const failures=[];
  try {
    check(await sourceBucket.upload(source,fixtureImage,{contentType:'image/png'}),phase+': seed source');
    assert(!exists(copied) && !exists(moved),phase+': unexpected initial target.');
    const copy=await bucket.copy(source,copied);
    if (allowed) {
      check(copy,phase+': cross-home copy');
      await intact(targetBucket,copied);
    } else assert(copy.error && !exists(copied),phase+': retired endpoint allowed cross-home copy.');
    await intact(sourceBucket,source);
    const move=await bucket.move(source,moved);
    if (allowed) {
      check(move,phase+': cross-home move');
      assert(!exists(source),phase+': cross-home move retained source.');
      await intact(targetBucket,moved);
    } else {
      assert(move.error && !exists(moved),phase+': retired endpoint allowed cross-home move.');
      await intact(sourceBucket,source);
    }
  } catch (error) { failures.push(error); }
  finally {
    try {
      if (exists(source)) check(await sourceBucket.remove([source]),phase+': clean source');
      const remaining=[copied,moved].filter(exists);
      if (remaining.length) check(await targetBucket.remove(remaining),phase+': clean destinations');
      assert(!exists(source) && !exists(copied) && !exists(moved),phase+': Storage fixture cleanup failed.');
    } catch (error) { failures.push(error); }
  }
  if (failures.length) throw new AggregateError(failures,phase+': cross-home Storage matrix failed.');
}

/** Only the dedicated runner can call this, after checking the empty loopback
 * stack and applying its test-only policies. No production endpoint exists. */
export async function testMembershipSessions({ target, sql, admin, runId, boundary = false }) {
  if (process.env.CI !== 'true' || process.env.GITHUB_ACTIONS !== 'true' ||
      !/^squiroo-v2-ci-\d+-\d+$/u.test(runId) || target.url !== 'http://127.0.0.1:54321' ||
      sql('select count(*) from auth.users') !== '0' || sql('select count(*) from public.households') !== '0') {
    throw new Error('Membership session prototype requires the verified empty ephemeral stack.');
  }
  const retirementTable = boundary ? 'squiroo_mutation.membership_retirements' : 'squiroo_session_test.retirements';
  const ids = [];
  const failures = [];
  const prefix = 'e2e-session-'+randomUUID();
  const client = () => createClient(target.url, target.publishable, options);
  async function signIn(account) {
    const c = client();
    const res = check(await c.auth.signInWithPassword({email:account.email,password:account.password}), 'Synthetic sign-in');
    assert(res.user.id===account.id, 'Unexpected actor.');
    const sid = requireMatch(claims(res.session).session_id);
    return { client:c, sid, session:res.session };
  }
  async function account(role) {
    const email = prefix+'-'+role+'@example.com';
    const password = 'E2e!'+randomUUID();
    const {user} = check(await admin.auth.admin.createUser({email,password,email_confirm:true}), 'Create synthetic account');
    const id = requireMatch(user.id);
    ids.push(id);
    return {id,email,password,...await signIn({id,email,password})};
  }
  async function createHome(owner,suffix) {
    const hid = requireMatch(check(await owner.client.rpc('create_normalized_household',{household_name:prefix+'-'+suffix}), 'Create fictional household'));
    const invite = check(await owner.client.rpc('get_household_invitation',{p_household_id:hid}), 'Read fixture invitation').code;
    return {hid,invite};
  }
  async function join(c,h) { check(await c.rpc('join_household',{invite_code:h.invite}), 'Join fictional household'); }
  const mid = (h,a) => requireMatch(sql("select membership_id from public.household_members where household_id='"+h.hid+"' and user_id='"+a.id+"'"));
  const prefs = (c,h) => c.from('notification_preferences').select('expiry_days').eq('household_id',h.hid);
  const writePrefs = (c,h,m,days) => c.rpc(boundary?'membership_write_notification_preferences':'test_session_write_notification_preferences',{
    p_household_id:h.hid,p_membership_id:m,p_expiry_days:days,p_freezer_days:180,p_offer_days:30,
    p_expiry:true,p_freezer:true,p_low:true,p_restock:true,p_offer:true
  });
  const readState = (c,h) => c.from('notification_personal_state').select('notification_key').eq('household_id',h.hid);
  const writeState = (c,h,m) => c.rpc(boundary?'membership_write_notification_state':'test_session_write_notification_state',{
    p_household_id:h.hid,p_membership_id:m,p_notification_key:'fictional-session-notice',
    p_status:'read',p_changed_at:new Date().toISOString(),p_snoozed_until:null
  });
  try {
    const owner = await account('owner');
    const peer = await account('peer');
    const otherOwner = await account('other-owner');
    const olderDevice = await signIn(peer);
    assert(peer.sid!==olderDevice.sid, 'Separate logins must create different sessions.');
    const home = await createHome(owner,'shared');
    const other = await createHome(otherOwner,'other');
    await join(peer.client,home);
    await join(peer.client,other);
    const original = mid(home,peer);
    const otherMid = mid(other,peer);
    const ownerMid = mid(home,owner);
    check(await writePrefs(peer.client,home,original,7),'Original preferences');
    check(await writeState(peer.client,home,original),'Original state');
    check(await writePrefs(peer.client,other,otherMid,8),'Other household preferences');
    check(await writePrefs(owner.client,home,ownerMid,20),'Owner preferences');
    const contract=(c,h)=>c.rpc('get_household_storage_contract',{p_household_id:h.hid});
    const restock=(c,h)=>c.rpc('get_restock_email_preference',{p_household_id:h.hid});
    const setRestock=(c,h,enabled)=>c.rpc('set_restock_email_preference',{p_household_id:h.hid,p_enabled:enabled});
    if (boundary) {
      assert(check(await contract(peer.client,home),'Original storage contract').version===2,'Original contract missing.');
      assert(check(await setRestock(peer.client,home,true),'Original personal restock').enabled===true,'Restock setting unavailable.');
      assert(check(await setRestock(peer.client,other,true),'Other home restock').enabled===true,'Other restock setting unavailable.');
      await verifyLegacyStorage({actor:peer.client,observer:owner.client,home,sql,allowed:true,phase:'Original member'});
    }

    assert(check(await prefs(olderDevice.client,home),'Old peer before retirement')[0]?.expiry_days===7,'Peer read before retirement failed.');

    // Only the isolated runner can set a retirement and delete its own
    // exact synthetic membership; the actual retirement RPC is future work.
    sql("begin; insert into "+retirementTable+" values ('"+home.hid+"','"+peer.id+"','"+original+"',clock_timestamp()); delete from public.household_members where household_id='"+home.hid+"' and user_id='"+peer.id+"' and membership_id='"+original+"'; commit");
    assert(sql("select count(*) from public.household_members where membership_id='"+original+"'")==='0','Synthetic retirement did not occur.');
    assert(check(await prefs(peer.client,home),'Old session while retired').length===0,'Retired member read data.');
    if (boundary) await verifyLegacyStorage({actor:peer.client,observer:owner.client,home,sql,allowed:false,phase:'Retired member'});

    if (boundary) {
      // The old join endpoint itself must deny readmission, before inserting
      // any new membership. A valid invitation is not a fresh Auth session.
      denied(await peer.client.rpc('join_household',{invite_code:home.invite}),'Old session rejoined.');
      assert(sql("select count(*) from public.household_members where household_id='"+home.hid+"' and user_id='"+peer.id+"'")==='0',
        'Old join created a membership.');
    }

    const fresh = await signIn(peer);
    assert(fresh.sid!==peer.sid && fresh.sid!==olderDevice.sid,'Fresh sign-in reused an old session.');
    await join(fresh.client,home);
    const current = mid(home,peer);
    if (boundary) {
      assert(check(await contract(fresh.client,home),'Fresh storage contract').version===2,'Fresh bootstrap denied.');
      assert(check(await setRestock(fresh.client,home,true),'Fresh personal restock').enabled===true,'Fresh restock write denied.');
      assert(check(await restock(fresh.client,home),'Fresh personal restock read').enabled===true,'Fresh restock read denied.');
      await verifyLegacyStorage({actor:fresh.client,observer:owner.client,home,sql,allowed:true,phase:'Fresh rejoined member'});
      await verifyCrossHomeStorage({actor:fresh.client,from:home,to:other,observerFrom:owner.client,observerTo:otherOwner.client,sql,allowed:true,phase:'Fresh cross-home control'});
    }

    assert(current!==original,'Rejoin reused retired membership identity.');
    // Create genuine shared settings after rejoin. Old devices must not be
    // able to read an identical revision reply, mutate or settle the rule.
    let settingsProbe;
    if (boundary) {
      const today=sql("select (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date");
      const end=sql("select ((statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date+5)::text");
      assert(/^\d{4}-\d{2}-\d{2}$/u.test(today) && /^\d{4}-\d{2}-\d{2}$/u.test(end),'Invalid fixture dates.');
      const [loc] = check(await owner.client.from('household_items').select('id,data').eq('household_id',home.hid).eq('kind','location'),'Fixture location query')
        .filter(row=>row.data.type==='cabinet');
      assert(loc?.id,'No synthetic cabinet found.');
      const stockParams={
        p_household_id:home.hid,p_operation_id:randomUUID(),
        p_payload:{name:'Fictional session settings stock',ean:'',locationId:loc.id,stockUnit:'cans',packSize:400,
          packUnit:'g',closed:7,opened:0,min:1,freezerLayoutId:null,freezerBoxId:null,openedRemaining:null,remainingEstimated:false,expiry:''}
      };
      const seeded=check(await fresh.client.rpc('create_normalized_manual_stock',stockParams),'Fresh direct synthetic stock');
      const budget={monthly:{},mealCents:null,basket:[],waste:[]},promoId=randomUUID();
      const promotion={productId:seeded.productId,shop:'Fictional market',date:today,amountCents:100,size:400,
        unit:'g',validFrom:today,validUntil:end,source:'Fictional flyer',active:true};
      const rule={startDate:today,quantity:1,interval:1,intervalUnit:'day',minimumStock:1,enabled:false,notificationsEnabled:false};
      const budgetParams={p_household_id:home.hid,p_expected_revision:0,p_settings:budget};
      const promotionParams={p_household_id:home.hid,p_id:promoId,p_expected_revision:0,p_data:promotion};
      const ruleParams={p_household_id:home.hid,p_stock_id:seeded.stockId,p_expected_unit:'cans',p_expected_revision:null,p_rule:rule};
      const savedBudget=check(await fresh.client.rpc('save_household_food_budget',budgetParams),'Fresh direct budget');
      const savedPromo=check(await fresh.client.rpc('save_active_promotion',promotionParams),'Fresh direct promotion');
      const savedRule=check(await fresh.client.rpc('save_inventory_consumption_rule_checked',ruleParams),'Fresh direct rule');
      assert(savedBudget.revision===1 && savedPromo===1 && savedRule.revision,'Fresh settings failed.');
      const sameRule={...ruleParams,p_expected_revision:savedRule.revision};
      const {p_expected_unit:ignoredUnit,...uncheckedRule}=sameRule;
      assert(ignoredUnit==='cans','Wrong fixture unit.');
      assert(check(await fresh.client.rpc('save_inventory_consumption_rule',uncheckedRule),'Fresh unchecked rule').revision===savedRule.revision,
        'Fresh direct rule retry failed.');
      const calls=[
        ['save_household_food_budget',budgetParams],
        ['save_active_promotion',promotionParams],
        ['save_inventory_consumption_rule_checked',sameRule],
        ['save_inventory_consumption_rule',uncheckedRule],
        ['delete_inventory_consumption_rule',{p_household_id:home.hid,p_stock_id:seeded.stockId,p_expected_revision:savedRule.revision}],
        ['reconcile_inventory_consumption',{p_household_id:home.hid}]
      ];
      assert(Array.isArray(check(await fresh.client.rpc(...calls[5]),'Fresh direct reconciliation')),'Fresh reconciliation failed.');
      settingsProbe={calls,budgetParams,promotionParams,ruleParams:sameRule,revision:savedRule.revision,stockParams,stockId:seeded.stockId};
      assert(check(await peer.client.rpc('save_household_food_budget',{...budgetParams,p_household_id:other.hid}),'Other home budget').revision===1,
        'Other home budget denied.');
    }


    // The old rows cascade on removal. Seed the rejoined instance first so
    // denial of reads cannot pass merely because a table is empty.
    denied(await writePrefs(fresh.client,home,original,9),'Fresh session accepted retired membership ID.');
    check(await writePrefs(fresh.client,home,current,9),'Fresh session scoped write');
    check(await writeState(fresh.client,home,current),'Fresh session state write');
    assert(check(await prefs(fresh.client,home),'Fresh read')[0]?.expiry_days===9,'New session did not regain data.');
    assert(check(await readState(fresh.client,home),'Fresh state read').length===1,'New state unavailable.');
    const privateResult=await (boundary
      ? fresh.client.schema('squiroo_mutation').from('membership_retirements').select('retired_at')
      : fresh.client.schema('squiroo_session_test').from('retirements').select('retired_at'));
    assert(privateResult.error && !privateResult.data,'Private retirement state exposed through API.');

    // A real refresh of an old device must not count as a new login.
    const refreshed = check(await olderDevice.client.auth.refreshSession(),'Refresh old session');
    assert(claims(refreshed.session).session_id===olderDevice.sid,'Refresh changed session identity unexpectedly.');
    for (const old of [peer.client,olderDevice.client]) {
      assert(check(await prefs(old,home),'Old read after rejoin').length===0,'Old session regained preference access.');
      assert(check(await readState(old,home),'Old state after rejoin').length===0,'Old session regained state access.');
      denied(await writePrefs(old,home,current,6),'Old session wrote using new membership ID.');
      denied(await writeState(old,home,current),'Old session wrote notification state.');
      denied(await old.from('notification_preferences').upsert({household_id:home.hid,user_id:peer.id,expiry_days:6}),
        'Old session wrote directly.');
      assert(check(await prefs(old,other),'Other household read')[0]?.expiry_days===8,'Unrelated household session was revoked.');
      if (boundary) {
        await verifyLegacyStorage({actor:old,observer:owner.client,home,sql,allowed:false,phase:old===peer.client?'Old session after rejoin':'Refreshed old session after rejoin'});
        await verifyLegacyStorage({actor:old,observer:otherOwner.client,home:other,sql,allowed:true,phase:'Old device in unrelated home'});
        if (old===peer.client) {
          await verifyCrossHomeStorage({actor:old,from:home,to:other,observerFrom:owner.client,observerTo:otherOwner.client,sql,allowed:false,phase:'Retired source to allowed home'});
          await verifyCrossHomeStorage({actor:old,from:other,to:home,observerFrom:otherOwner.client,observerTo:owner.client,sql,allowed:false,phase:'Allowed source to retired home'});
        }
        denied(await old.rpc('join_household',{invite_code:home.invite}),'Old rejoin returned success after readmission.');
        denied(await contract(old,home),'Old direct definer leaked storage contract.');
        denied(await restock(old,home),'Old direct definer leaked restock preference.');
        denied(await setRestock(old,home,false),'Old direct definer modified restock preference.');
        for (const [rpc,params] of settingsProbe.calls) {
          denied(await old.rpc(rpc,params),'Old direct settings RPC allowed: '+rpc);
        }
        const {budgetParams}=settingsProbe;
        assert(check(await old.rpc('save_household_food_budget',{...budgetParams,p_household_id:other.hid}),'Other home budget retry').revision===1,
          'Unrelated home settings retry denied.');

        assert(check(await old.rpc('get_household_invitation',{p_household_id:home.hid}),'Old invitation query')===null,
          'Old invitation RPC exposed a code.');
        assert(check(await old.rpc('get_household_membership',{p_household_id:home.hid}),'Old membership snapshot')===null,
          'Old membership RPC exposed rows.');
        assert(check(await contract(old,other),'Other home storage contract').version===2 &&
          check(await restock(old,other),'Other home restock preference').enabled===true,
          'Unrelated home read was revoked.');

        assert(check(await old.from('household_members').select('membership_id').eq('household_id',home.hid),'Old membership discovery').length===0,
          'Old session discovered membership rows.');
        assert(check(await old.from('households').select('id').eq('id',home.hid),'Old household discovery').length===0,
          'Old session discovered retired household.');
        assert(!check(await old.rpc('is_household_member',{hid:home.hid}),'Old membership predicate'),'Old membership predicate returned true.');
        denied(await old.rpc('membership_read_notification_preferences',{p_household_id:home.hid,p_membership_id:current}),
          'Old scoped read accepted the current membership.');
        const operationId=randomUUID();
        denied(await old.rpc('run_membership_inventory_workflow',{p_household_id:home.hid,p_membership_id:current,
          p_operation_id:operationId,p_workflow:'mutate_normalized_recipe',p_payload:{}}),'Old workflow reached business validation.');
        assert(sql("select count(*) from squiroo_mutation.operation_memberships where operation_id='"+operationId+"'")==='0',
          'Old session bound a workflow ID.');
        denied(await old.rpc('add_normalized_manual_shopping_item',{
          p_household_id:home.hid,p_operation_id:operationId,p_payload:{name:'Old session write'}}),
          'Readmitted old session reached original manual shopping definer.');
        await denyDirectNormalizedRoutes(old,home);
        await denyLegacyAliasRoutes(old,home);
        denied(await old.rpc('create_normalized_manual_stock',settingsProbe.stockParams),
          'Readmitted old device replayed the actual fresh stock receipt.');

        const path=home.hid+'/recipes/member-'+current+'-'+randomUUID()+'.png';
        const upload=await old.storage.from('household-files').upload(path,fixtureImage,{contentType:'image/png'});
        if (!upload.error) {
          check(await fresh.client.storage.from('household-files').remove([path]),'Remove unexpected synthetic file');
          throw new Error('Old scoped upload was accepted.');
        }
      }
    }
    assert(check(await prefs(fresh.client,home),'Fresh read after rejected old writes')[0]?.expiry_days===9,'Old session changed fresh preferences.');
    if (boundary) {
      assert(check(await restock(fresh.client,home),'Restock after rejected old writes').enabled===true,'Old session changed fresh restock.');
      assert(check(await fresh.client.rpc('save_household_food_budget',settingsProbe.budgetParams),'Fresh budget retry').revision===1,'Old session altered shared budget.');
      assert(check(await fresh.client.rpc('save_active_promotion',settingsProbe.promotionParams),'Fresh promotion retry')===1,'Old session altered promotion.');
      assert(check(await fresh.client.rpc('save_inventory_consumption_rule_checked',settingsProbe.ruleParams),'Fresh rule retry').revision===settingsProbe.revision,
        'Old session altered/deleted rule.');
      const stockReplay=check(await fresh.client.rpc('create_normalized_manual_stock',settingsProbe.stockParams),'Fresh direct stock receipt replay');
      assert(stockReplay.replayed===true && stockReplay.stockId===settingsProbe.stockId,'Fresh stock receipt changed.');
      assert(sql("select count(*) from public.inventory_operations where household_id='"+home.hid+"' and operation_id='"+settingsProbe.stockParams.p_operation_id+"'")==='1',
        'Fresh stock operation duplicated.');


      const currentRows=check(await fresh.client.from('household_members').select('membership_id').eq('household_id',home.hid),'Fresh membership discovery');
      assert(currentRows.some(row=>row.membership_id===current),'Fresh membership unavailable.');
      assert(check(await fresh.client.rpc('is_household_member',{hid:home.hid}),'Fresh membership predicate'),'Fresh membership predicate false.');
      const path=home.hid+'/recipes/member-'+current+'-'+randomUUID()+'.png';
      const bucket=fresh.client.storage.from('household-files');
      try {
        check(await bucket.upload(path,fixtureImage,{contentType:'image/png'}),'Fresh scoped upload');
        const downloaded=check(await bucket.download(path),'Fresh file read');
        assert(Buffer.from(await downloaded.arrayBuffer()).equals(fixtureImage),'Fresh read had wrong bytes.');
        for (const old of [peer.client,olderDevice.client]) {
          assert((await old.storage.from('household-files').download(path)).error,'Old session downloaded fresh file.');
          assert((await old.storage.from('household-files').createSignedUrl(path,60)).error,'Old session obtained a new signed link.');
        }
      } finally {
        check(await bucket.remove([path]),'Remove synthetic uploaded file');
      }
    }
    assert(check(await prefs(owner.client,home),'Owner read')[0]?.expiry_days===20,'Owner state changed.');
    if (boundary) {
      const currentOwnership=check(await owner.client.rpc('get_household_membership',{p_household_id:home.hid}),'Current owner snapshot');
      const transferred=check(await owner.client.rpc('membership_transfer_household_ownership',{
        p_household_id:home.hid,p_membership_id:ownerMid,p_expected_revision:currentOwnership.revision,p_target_membership_id:current
      }),'Transfer to fresh member');
      assert(transferred.members.some(m=>m.id===current && m.role==='owner'),'Fresh member did not become owner.');
      const currentInvite=check(await fresh.client.rpc('get_household_invitation',{p_household_id:home.hid}),'Fresh owner invite');
      for (const old of [peer.client,olderDevice.client]) {
        denied(await old.rpc('change_household_invitation',{p_household_id:home.hid,p_expected_revision:currentInvite.revision,p_enable:true}),
          'Old device rotated fresh owner invitation.');
        denied(await old.rpc('transfer_household_ownership',{
          p_household_id:home.hid,p_expected_revision:transferred.revision,p_target_membership_id:ownerMid}),
          'Old device transferred fresh owner household.');
        denied(await old.rpc('membership_transfer_household_ownership',{
          p_household_id:home.hid,p_membership_id:current,p_expected_revision:transferred.revision,p_target_membership_id:ownerMid}),
          'Old device transferred using current owner instance.');
      }
      const rotated=check(await fresh.client.rpc('membership_change_household_invitation',{
        p_household_id:home.hid,p_membership_id:current,p_expected_revision:currentInvite.revision,p_enable:true}),
        'Fresh owner invitation rotation');
      assert(rotated.code!==currentInvite.code,'Fresh owner invitation did not rotate.');
      const restored=check(await fresh.client.rpc('membership_transfer_household_ownership',{
        p_household_id:home.hid,p_membership_id:current,p_expected_revision:transferred.revision,p_target_membership_id:ownerMid}),
        'Fresh owner restores ownership');
      assert(restored.members.some(m=>m.id===ownerMid && m.role==='owner') && restored.members.some(m=>m.id===current && m.role==='member'),
        'Ownership restoration lost a member.');
    }

    // Capture the real signed JWT before local sign-out and use that bearer
    // explicitly, so the SDK cannot silently substitute a new session.
    const signedOutBearer=fresh.session.access_token;
    check(await fresh.client.auth.signOut({scope:'local'}),'Synthetic local sign-out');
    const staleBearer=createClient(target.url,target.publishable,{...options,global:{headers:{Authorization:'Bearer '+signedOutBearer}}});
    assert(check(await prefs(staleBearer,home),'Signed-out session read').length===0,'Signed-out session retained access.');
    denied(await writePrefs(staleBearer,home,current,10),'Signed-out session retained writes.');
    if (boundary) {
      await verifyLegacyStorage({actor:staleBearer,observer:owner.client,home,sql,allowed:false,phase:'Signed-out bearer'});
      denied(await contract(staleBearer,home),'Signed-out bearer read storage contract.');
      denied(await restock(staleBearer,home),'Signed-out bearer read restock.');
      denied(await setRestock(staleBearer,home,false),'Signed-out bearer changed restock.');
      for (const [rpc,params] of settingsProbe.calls) {
        denied(await staleBearer.rpc(rpc,params),'Signed-out bearer allowed settings RPC: '+rpc);
      }
      await denyDirectNormalizedRoutes(staleBearer,home);
      await denyLegacyAliasRoutes(staleBearer,home);
      denied(await staleBearer.rpc('create_normalized_manual_stock',settingsProbe.stockParams),
        'Signed-out bearer recovered an existing stock receipt.');


    }

    assert(check(await prefs(peer.client,other),'Other device after local sign-out')[0]?.expiry_days===8,'Local sign-out invalidated another device.');
  } catch (error) {
    failures.push(error);
  } finally {
    for (const id of ids.reverse()) {
      try { check(await admin.auth.admin.deleteUser(id),'Delete fictional account'); }
      catch (error) { failures.push(error); }
    }
  }
  if (failures.length) throw new AggregateError(failures,'Membership session prototype failed.');
}
