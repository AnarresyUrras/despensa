// Disposable real Auth/API test only. Uses synthetic accounts and a temporary
// grant that is revoked before the normal authenticated matrix starts.
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const clientOptions = { auth:{ persistSession:false,autoRefreshToken:false } };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
function requireCheck(ok,label) {
  if (!ok) throw new Error('Account profile fixture failed: '+label);
}

export async function testAccountProfileExport({target,admin,sql,runId}) {
  if (process.env.CI!=='true'||process.env.GITHUB_ACTIONS!=='true'||
      !/^squiroo-v2-ci-\d+-\d+$/u.test(runId) ||
      new URL(target.url).hostname !== '127.0.0.1' || new URL(target.url).port !== '54321' ||
      process.env.E2E_V2_SUPABASE_URL || process.env.SUPABASE_ACCESS_TOKEN) {
    throw new Error('Account profile fixture requires a disposable local Actions stack');
  }
  const grantCheck="select has_function_privilege('authenticated','public.export_own_account_profile()','EXECUTE')::text";
  requireCheck(sql(grantCheck)==='false'&&sql('select count(*) from auth.users')==='0','empty dormant stack');
  const ids=[];
  const authA=createClient(target.url,target.publishable,clientOptions);
  const authB=createClient(target.url,target.publishable,clientOptions);
  const marker='Fixture-only-private-metadata';
  const emailA='profile-a-'+randomUUID()+'@example.com';
  const emailB='profile-b-'+randomUUID()+'@example.com';
  const password='Fixture-only!'+randomUUID();
  try {
    for(const email of [emailA,emailB]){
      const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{marker}});
      requireCheck(!error&&uuid.test(data?.user?.id??''),'synthetic account creation');
      ids.push(data.user.id);
    }
    const a=await authA.auth.signInWithPassword({email:emailA,password});
    const b=await authB.auth.signInWithPassword({email:emailB,password});
    requireCheck(!a.error&&a.data?.user?.id===ids[0]&&!b.error&&b.data?.user?.id===ids[1]&&
      a.data?.session?.access_token&&b.data?.session?.access_token,'real Auth login');
    const before=await authA.rpc('export_own_account_profile');
    requireCheck(before.error&&!before.data,'dormant RPC unavailable');
    sql('grant execute on function public.export_own_account_profile() to authenticated');
    sql("notify pgrst, 'reload schema'");
    let result;
    for(let i=0;i<20;i++){
      result=await authA.rpc('export_own_account_profile');
      if(!result.error)break;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    requireCheck(!result?.error&&result?.data?.scope==='own_account_profile'&&
      result.data.account?.userId===ids[0]&&result.data.account?.email===emailA&&
      result.data.account.emailConfirmedAt&&Object.keys(result.data.account).sort().join(',')===
        'createdAt,email,emailConfirmedAt,updatedAt,userId'&&
      !JSON.stringify(result.data).includes(emailB)&&!JSON.stringify(result.data).includes(marker),'own fields only');
    const peer=await authB.rpc('export_own_account_profile');
    requireCheck(!peer.error&&peer.data?.account?.userId===ids[1]&&peer.data?.account?.email===emailB&&
      !JSON.stringify(peer.data).includes(emailA),'different account independent');
    const injected=await authA.rpc('export_own_account_profile',{user_id:ids[1]});
    requireCheck(injected.error&&!injected.data,'no caller-supplied user filter');
    const anon=createClient(target.url,target.publishable,clientOptions);
    const anonymous=await anon.rpc('export_own_account_profile');
    requireCheck(anonymous.error&&!anonymous.data,'signed-out denial');

    requireCheck(sql("select count(*) from auth.sessions where user_id='"+ids[0]+"'")==='1','one synthetic session');
    sql("update auth.sessions set created_at=now()-interval '16 minutes' where user_id='"+ids[0]+"'");
    const old=await authA.rpc('export_own_account_profile');
    requireCheck(old.error?.code==='PT401'&&!old.data,'old login denied');
    const refresh=await authA.auth.refreshSession();
    requireCheck(!refresh.error&&refresh.data?.session?.access_token,'refresh for old session');
    const stillOld=await authA.rpc('export_own_account_profile');
    requireCheck(stillOld.error?.code==='PT401'&&!stillOld.data,'refresh does not restore recent login');
    requireCheck(!(await authB.rpc('export_own_account_profile')).error,'peer remains eligible');
    requireCheck(!(await authA.auth.signOut({scope:'local'})).error,'old account signout');
    const fresh=await authA.auth.signInWithPassword({email:emailA,password});
    requireCheck(!fresh.error&&fresh.data?.session?.access_token,'fresh real sign-in');
    const permitted=await authA.rpc('export_own_account_profile');
    requireCheck(!permitted.error&&permitted.data?.account?.userId===ids[0],'fresh sign-in restores eligibility');
    const staleBearer=fresh.data.session.access_token;
    requireCheck(!(await authA.auth.signOut({scope:'local'})).error,'fresh signout');
    const staleClient=createClient(target.url,target.publishable,{...clientOptions,
      global:{headers:{Authorization:'Bearer '+staleBearer}}});
    const revoked=await staleClient.rpc('export_own_account_profile');
    requireCheck(revoked.error&&!revoked.data,'logged-out bearer denied');
  } finally {
    sql('revoke all on function public.export_own_account_profile() from authenticated');
    sql("notify pgrst, 'reload schema'");
    await authA.auth.signOut({scope:'local'}).catch(()=>undefined);
    await authB.auth.signOut({scope:'local'}).catch(()=>undefined);
    for(const id of ids) requireCheck(!(await admin.auth.admin.deleteUser(id)).error,'remove synthetic account');
    requireCheck(sql(grantCheck)==='false'&&sql('select count(*) from auth.users')==='0'&&
      sql('select count(*) from auth.sessions')==='0','dormancy restored and synthetic cleanup');
  }
  console.log('PASS: real isolated account profile Auth, own fields, old refresh, signout, restored dormancy and cleanup.');
}
