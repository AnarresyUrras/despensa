import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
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

/** Only the dedicated runner can call this, after checking the empty loopback
 * stack and applying its test-only policies. No production endpoint exists. */
export async function testMembershipSessions({ target, sql, admin, runId }) {
  if (process.env.CI !== 'true' || process.env.GITHUB_ACTIONS !== 'true' ||
      !/^squiroo-v2-ci-\d+-\d+$/u.test(runId) || target.url !== 'http://127.0.0.1:54321' ||
      sql('select count(*) from auth.users') !== '0' || sql('select count(*) from public.households') !== '0') {
    throw new Error('Membership session prototype requires the verified empty ephemeral stack.');
  }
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
  const writePrefs = (c,h,m,days) => c.rpc('membership_write_notification_preferences',{
    p_household_id:h.hid,p_membership_id:m,p_expiry_days:days,p_freezer_days:180,p_offer_days:30,
    p_expiry:true,p_freezer:true,p_low:true,p_restock:true,p_offer:true
  });
  const readState = (c,h) => c.from('notification_personal_state').select('notification_key').eq('household_id',h.hid);
  const writeState = (c,h,m) => c.rpc('membership_write_notification_state',{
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
    assert(check(await prefs(olderDevice.client,home),'Old peer before retirement')[0]?.expiry_days===7,'Peer read before retirement failed.');

    // Only the isolated runner can set a retirement and delete its own
    // exact synthetic membership; the actual retirement RPC is future work.
    sql("begin; insert into squiroo_session_test.retirements values ('"+home.hid+"','"+peer.id+"','"+original+"',clock_timestamp()); delete from public.household_members where household_id='"+home.hid+"' and user_id='"+peer.id+"' and membership_id='"+original+"'; commit");
    assert(sql("select count(*) from public.household_members where membership_id='"+original+"'")==='0','Synthetic retirement did not occur.');
    assert(check(await prefs(peer.client,home),'Old session while retired').length===0,'Retired member read data.');

    const fresh = await signIn(peer);
    assert(fresh.sid!==peer.sid && fresh.sid!==olderDevice.sid,'Fresh sign-in reused an old session.');
    await join(fresh.client,home);
    const current = mid(home,peer);
    assert(current!==original,'Rejoin reused retired membership identity.');

    // The old rows cascade on removal. Seed the rejoined instance first so
    // denial of reads cannot pass merely because a table is empty.
    denied(await writePrefs(fresh.client,home,original,9),'Fresh session accepted retired membership ID.');
    check(await writePrefs(fresh.client,home,current,9),'Fresh session scoped write');
    check(await writeState(fresh.client,home,current),'Fresh session state write');
    assert(check(await prefs(fresh.client,home),'Fresh read')[0]?.expiry_days===9,'New session did not regain data.');
    assert(check(await readState(fresh.client,home),'Fresh state read').length===1,'New state unavailable.');
    const privateResult=await fresh.client.schema('squiroo_session_test').from('retirements').select('retired_at');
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
    }
    assert(check(await prefs(fresh.client,home),'Fresh read after rejected old writes')[0]?.expiry_days===9,'Old session changed fresh preferences.');
    assert(check(await prefs(owner.client,home),'Owner read')[0]?.expiry_days===20,'Owner state changed.');
    // Capture the real signed JWT before local sign-out and use that bearer
    // explicitly, so the SDK cannot silently substitute a new session.
    const signedOutBearer=fresh.session.access_token;
    check(await fresh.client.auth.signOut({scope:'local'}),'Synthetic local sign-out');
    const staleBearer=createClient(target.url,target.publishable,{...options,global:{headers:{Authorization:'Bearer '+signedOutBearer}}});
    assert(check(await prefs(staleBearer,home),'Signed-out session read').length===0,'Signed-out session retained access.');
    denied(await writePrefs(staleBearer,home,current,10),'Signed-out session retained writes.');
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
