import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
if (!process.argv[2]) throw Error('Pass the absolute root of the Squiroo checkout.');
const root=path.resolve(process.argv[2]);
const draft=path.join(root,'docs/v1-retirement-draft/01-v2-only-bootstrap.DRAFT.sql');
const db=new PGlite({extensions:{pgcrypto}});
try {
await db.exec(`
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE SCHEMA extensions;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,aud text,role text,email_confirmed_at timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
GRANT USAGE ON SCHEMA auth,storage,extensions TO anon,authenticated,service_role;
CREATE TABLE storage.buckets(id text PRIMARY KEY,public boolean,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name,'/') $$;
INSERT INTO storage.buckets VALUES ('household-files',false,5242880,ARRAY['image/jpeg','image/png','image/webp','application/pdf']);
CREATE PUBLICATION supabase_realtime;
`);
const dir=root+'/supabase/migrations';
const migrations=(await readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
// Documented dependency order, not alphabetical for DB-03.
const cooking='20261209_atomic_cooking_purchases.sql'; migrations.splice(migrations.indexOf(cooking),1); migrations.splice(migrations.indexOf('20261209_atomic_meal_planning.sql')+1,0,cooking);
for(const name of migrations){
 try { await db.exec((await readFile(dir+'/'+name,'utf8')).replace(/^\uFEFF/,'')); }
 catch(e){ console.error('BASE MIGRATION FAILURE',name,e.message); process.exitCode=1; throw e; }
}
console.log('Loaded exact branch migration chain:',migrations.length);
const SQL=await readFile(draft,'utf8');
const run=async (statement)=>{ await db.exec(statement); };
const q=async(s)=>(await db.query(s)).rows;
const assert=(x,msg)=>{if(!x)throw Error(msg);};
const old='00000000-0000-4000-8000-000000000001',owner='00000000-0000-4000-8000-000000000002',peer='00000000-0000-4000-8000-000000000003',outsider='00000000-0000-4000-8000-000000000004';
await run(`INSERT INTO auth.users(id,aud,role,email) VALUES ('${old}','authenticated','authenticated','old@example.invalid'),('${owner}','authenticated','authenticated','owner@example.invalid'),('${peer}','authenticated','authenticated','peer@example.invalid'),('${outsider}','authenticated','authenticated','outside@example.invalid');`);
await run(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${old}',false); SELECT public.create_household('Legacy blocker'); RESET ROLE;`);
const before=await q("SELECT count(*)::int AS homes FROM public.households");
try {await run(SQL); throw Error('Expected cutover failure did not happen');}
catch(e){if(!e.message.includes('Cannot retire v1'))throw e;await run('ROLLBACK;');}
assert((await q("SELECT version FROM public.household_storage_contracts"))[0].version===1,'v1 blocker changed');
assert((await q("SELECT count(*)::int AS homes FROM public.households"))[0].homes===before[0].homes,'failed cutover changed homes');
console.log('PASS incompatible precondition aborts transaction; preexisting test fixture unchanged');
await run("DELETE FROM public.households WHERE name='Legacy blocker';");
await run(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${old}',false); SELECT public.create_normalized_household('Existing v2'); RESET ROLE;`);
const snapshot=await q("SELECT h.id,h.name,c.version,c.writes_paused, (SELECT count(*)::int FROM public.household_items i WHERE i.household_id=h.id) AS items FROM public.households h JOIN public.household_storage_contracts c ON c.household_id=h.id ORDER BY h.id");
await run(SQL);
assert(JSON.stringify(await q("SELECT h.id,h.name,c.version,c.writes_paused, (SELECT count(*)::int FROM public.household_items i WHERE i.household_id=h.id) AS items FROM public.households h JOIN public.household_storage_contracts c ON c.household_id=h.id ORDER BY h.id"))===JSON.stringify(snapshot),'existing v2 fixture modified');
console.log('PASS existing v2 household, contract, location records preserved by draft');
await run(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${owner}',false);`);
try{await run("SELECT public.create_household('Stale client');");throw Error('Legacy create unexpectedly worked');}catch(e){if(e.code!=='PT426')throw e;}
await run('RESET ROLE;');
assert((await q("SELECT count(*)::int AS homes FROM public.households"))[0].homes===1,'legacy failed creation left a home');
console.log('PASS old RPC explicitly blocks, without an orphan');
const updated=await readFile(path.join(root,'docs/v1-retirement-draft/01-v2-only-bootstrap-test.DRAFT.sql'),'utf8');
await run(updated);
console.log('PASS updated actual project SQL bootstrap regression: RLS, seed locations, duplicate/invalid/anonymous guards, join and peer writes');
assert((await q("SELECT count(*)::int AS homes FROM public.households"))[0].homes===1,'regression fixture failed rollback');
try{await run("UPDATE public.household_storage_contracts SET version=1;");throw Error('Unexpected v1 contract allowed');}catch(e){if(e.code!=='23514')throw e;}
console.log('PASS explicit constraint refuses v1 contract');
} catch(e) { console.error('REHEARSAL FAILURE',e.code,e.message); process.exitCode=1; } finally { await db.close(); }
