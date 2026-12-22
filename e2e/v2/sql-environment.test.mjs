import assert from 'node:assert/strict';
import test from 'node:test';
import { isolatedDatabaseEnv } from '../../scripts/test-v2-automation.mjs';
import { V2_TEST_SUPABASE_URL } from './environment.mjs';

const ref = new URL(V2_TEST_SUPABASE_URL).hostname.split('.')[0];
const direct = 'postgresql://postgres:fictional@db.'+ref+'.supabase.co/postgres';

test('SQL preflight cannot use a different Supabase project or a random local database', () => {
  for (const url of [undefined, 'postgresql://postgres:fictional@db.other.supabase.co/postgres',
    'postgresql://postgres.other:fictional@aws-0-eu-central-1.pooler.supabase.com/postgres',
    'postgresql://postgres@localhost:5432/postgres', direct+'?host=prod.example.com',
    'postgresql://postgres:fictional@db.'+ref+'.supabase.co.example.com/postgres']) {
    assert.throws(() => isolatedDatabaseEnv(url, {}));
  }
  assert.equal(isolatedDatabaseEnv('postgresql://postgres@localhost/squiroo_v2_test', {}).PGDATABASE, 'squiroo_v2_test');
});

test('SQL preflight pins libpq to the approved target without inherited overrides', () => {
  const parent = { PATH: '/bin', PGHOSTADDR: '192.0.2.3', pgservice: 'foreign', E2E_V2_SUPABASE_SECRET_KEY: 'fictional' };
  const env = isolatedDatabaseEnv(direct, parent);
  assert.equal(env.PGHOST, 'db.'+ref+'.supabase.co');
  assert.equal(env.PGSSLMODE, 'verify-full');
  assert.equal(env.PGHOSTADDR, undefined);
  assert.equal(env.pgservice, undefined);
  assert.equal(env.E2E_V2_SUPABASE_SECRET_KEY, undefined);
  assert.equal(env.PATH, '/bin');
});
