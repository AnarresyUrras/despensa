// Run from the repository root with Node 24, only against the dedicated test project.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

const test = parseEnv(readFileSync('.env.security.local', 'utf8'));
const prod = parseEnv(readFileSync('.env', 'utf8'));
const url = test.VITE_SUPABASE_URL?.replace(/\/$/, '');
const key = test.VITE_SUPABASE_ANON_KEY;
const ref = process.env.SEC04_TEST_REF?.trim();
if (!ref || !/^[a-z0-9]{20}$/.test(ref) || url !== `https://${ref}.supabase.co` ||
    !prod.VITE_SUPABASE_URL || new URL(url).hostname === new URL(prod.VITE_SUPABASE_URL).hostname ||
    !key || key === prod.VITE_SUPABASE_ANON_KEY) {
  throw new Error('Safety guard: explicitly identify the independent test project.');
}
if (!key.startsWith('sb_publishable_') && (key.split('.').length !== 3 || JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role !== 'anon')) {
  throw new Error('Use a public/anon client key.');
}
const makeClient = () => createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false}});
const must = ({data, error}, label) => { if (error) throw new Error(`${label}: ${error.code || error.message}`); return data; };
const pass = label => console.log(`PASS: ${label}`);
const denied = (r, code) => assert.equal(r.error?.code, code, `Expected ${code}; got ${r.error?.code || 'success'}`);
async function login(label) {
  const c = makeClient();
  const email = process.env[`SEC04_${label}_EMAIL`];
  const password = process.env[`SEC04_${label}_PASSWORD`];
  assert(email && password, `Missing test account ${label}`);
  const {user} = must(await c.auth.signInWithPassword({email,password}), `Sign in ${label}`);
  const memberships = must(await c.from('household_members').select('household_id').eq('user_id',user.id), `Membership ${label}`);
  return {c, user, memberships};
}
const sessions = [];
const ids = new Set();
const anon = makeClient();
let a, hid;
function params(id, quantity, delta, operation = randomUUID()) {
  ids.add(`op:${operation}`);
  return {p_household_id:hid,p_operation_id:operation,p_item_id:id,p_quantity:quantity,p_delta:delta};
}
const rpc = (c,p) => c.rpc('adjust_inventory_quantity',p);
async function fixture(kind, data) {
  const id = `db03-test-${randomUUID()}`;
  ids.add(id);
  must(await a.c.from('household_items').insert({household_id:hid,id,kind,data:{id,name:'DB-03 fictional fixture',location:'Schrank 1',...data}}),'Create fixture');
  return id;
}
async function read(id) {
  return must(await a.c.from('household_items').select('data').eq('household_id',hid).eq('id',id).single(),'Read fixture').data;
}
async function count(id) {
  return must(await a.c.from('household_items').select('id').eq('household_id',hid).eq('id',id),'Read movement').length;
}
try {
  a = await login('A'); sessions.push(a);
  const a2 = await login('A'); sessions.push(a2);
  const b = await login('B'); sessions.push(b);
  const d = await login('D'); sessions.push(d);
  assert.equal(new Set([a.user.id,b.user.id,d.user.id]).size,3);
  assert.equal(a.memberships.length,1);
  assert.equal(b.memberships.length,1);
  assert.equal(d.memberships.length,0);
  hid = a.memberships[0].household_id;
  assert.notEqual(hid,b.memberships[0].household_id);

  const meal = await fixture('meal',{portions:9,small:0});
  const p1 = params(meal,'M',-1), p2 = params(meal,'M',-1);
  const pair = await Promise.all([rpc(a.c,p1),rpc(a2.c,p2)]);
  pair.forEach(r => must(r,'Concurrent deduction'));
  assert.equal((await read(meal)).portions,7);
  assert.equal(await count(`op:${p1.p_operation_id}`),1);
  assert.equal(await count(`op:${p2.p_operation_id}`),1);
  pass('Two concurrent deductions: 9 -> 7, two movement records');

  const last = await fixture('meal',{portions:1,small:0});
  const results = await Promise.all([rpc(a.c,params(last,'M',-1)),rpc(a2.c,params(last,'M',-1))]);
  assert.equal(results.filter(r => !r.error).length,1);
  denied(results.find(r => r.error),'22023');
  assert.equal((await read(last)).portions,0);
  pass('Only one client can consume the last portion');

  const stock = await fixture('stock',{closed:5,opened:2,unit:'Packungen'});
  const retry = params(stock,'closed',-1);
  const duplicates = await Promise.all([rpc(a.c,retry),rpc(a2.c,retry)]);
  const receipts = duplicates.map(r => must(r,'Duplicate delivery'));
  assert.equal(receipts.filter(x => x.replayed).length,1);
  assert.equal((await read(stock)).closed,4);
  assert.equal(await count(`op:${retry.p_operation_id}`),1);
  denied(await rpc(a.c,{...retry,p_delta:-2}),'22023');
  assert.equal((await read(stock)).closed,4);
  pass('Concurrent duplicate executes once; different payload rejected');

  const mixed = await fixture('meal',{portions:4,small:2});
  must(await rpc(a.c,params(mixed,'S',-1)),'Consume S');
  must(await rpc(a.c,params(mixed,'M',1)),'Add M');
  must(await rpc(a.c,params(mixed,'S',1)),'Add S');
  assert.deepEqual([(await read(mixed)).portions,(await read(mixed)).small],[5,2]);
  must(await rpc(a.c,params(stock,'opened',-1)),'Consume opened');
  must(await rpc(a.c,params(stock,'closed',2)),'Add closed');
  assert.deepEqual([(await read(stock)).closed,(await read(stock)).opened],[6,1]);
  for(const p of [params(stock,'closed',0),params(stock,'S',1),params(mixed,'S',-3),params(stock,'opened',-2),params(mixed,'invalid',1)]) denied(await rpc(a.c,p),'22023');
  assert.equal((await read(mixed)).small,2);
  assert.equal((await read(stock)).opened,1);
  pass('Stock and M/S additions, deductions and invalid quantities');

  // Deliberately collide with the deterministic movement ID to force an insert failure.
  const rollback = params(stock,'closed',-1);
  const logId = `op:${rollback.p_operation_id}`;
  must(await a.c.from('household_items').insert({household_id:hid,id:logId,kind:'log',data:{id:logId,name:'DB-03 rollback fixture'}}),'Insert collision');
  denied(await rpc(a.c,rollback),'23505');
  assert.equal((await read(stock)).closed,6);
  must(await a.c.from('household_items').delete().eq('household_id',hid).eq('id',logId),'Remove collision');
  const successful = must(await rpc(a.c,rollback),'Retry rolled back operation');
  assert.equal(successful.replayed,false);
  assert.equal((await read(stock)).closed,5);
  pass('Movement failure rolls back quantity and operation ID');

  for (const [label,c] of [['B',b.c],['D',d.c],['anonymous',anon]]) {
    denied(await rpc(c,params(stock,'closed',-1)),'42501');
    const ledger = await c.from('inventory_operations').select('operation_id').eq('household_id',hid);
    assert(ledger.error?.code === '42501' || (!ledger.error && ledger.data.length === 0));
    pass(`${label}: RPC and ledger access denied`);
  }
  assert.equal((await read(stock)).closed,5);
  denied(await a.c.from('inventory_operations').select('operation_id'),'42501');
  pass('Even household members have no direct operation-ledger access');
  console.log('PASS: DB-03 server contract checks completed.');
} catch(e) { console.error('FAIL:',e.message); process.exitCode = 1; }
finally {
  if(a && hid && ids.size) {
    // Never delete existing records: only UUID fixture IDs and their exact movement IDs.
    const cleanup = await a.c.from('household_items').delete().eq('household_id',hid).in('id',[...ids]);
    if(cleanup.error) { console.error('Fixture cleanup failed; inspect test project only.'); process.exitCode=1; }
    else pass('Disposable inventory and movement fixtures cleaned up');
  }
  for(const s of sessions) await s.c.auth.signOut({scope:'local'});
}
