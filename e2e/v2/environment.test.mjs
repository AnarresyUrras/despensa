import assert from 'node:assert/strict';
import test from 'node:test';
import { readV2Environment, V2_TEST_SUPABASE_URL } from './environment.mjs';

const valid = { E2E_V2_SUPABASE_URL: V2_TEST_SUPABASE_URL,
  E2E_V2_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fiction',
  E2E_V2_SUPABASE_SECRET_KEY: 'sb_secret_fiction' };

test('only the approved test project can receive fixture writes', () => {
  assert.equal(readV2Environment(valid).url, V2_TEST_SUPABASE_URL);
  for (const url of [undefined, 'https://other.supabase.co', V2_TEST_SUPABASE_URL+'/', 'http://127.0.0.1:54321']) {
    assert.throws(() => readV2Environment({ ...valid, E2E_V2_SUPABASE_URL:url }), /isolated test project/);
  }
});
test('publishable and administrative credentials cannot be swapped or omitted', () => {
  assert.throws(() => readV2Environment({ ...valid, E2E_V2_SUPABASE_PUBLISHABLE_KEY: valid.E2E_V2_SUPABASE_SECRET_KEY }), /publishable key/);
  assert.throws(() => readV2Environment({ ...valid, E2E_V2_SUPABASE_SECRET_KEY:'' }), /exactly one fixture source/);
  assert.throws(() => readV2Environment({ ...valid, E2E_V2_FIXTURE_FILE:'/tmp/fixtures.json' }), /exactly one fixture source/);
  assert.equal(readV2Environment({ ...valid, E2E_V2_SUPABASE_SECRET_KEY:'', E2E_V2_FIXTURE_FILE:'/tmp/fixtures.json' }).accountsFile, '/tmp/fixtures.json');
});

test('ephemeral Linux CI accepts only its exact loopback stack and generated per-run guard', () => {
  const local = { ...valid,
    CI: 'true', GITHUB_ACTIONS: 'true', E2E_V2_TARGET: 'ephemeral-ci',
    E2E_V2_SUPABASE_URL: 'http://127.0.0.1:54321',
    RUNNER_TEMP: '/runner/temp', E2E_V2_LOCAL_RUN_ID: 'squiroo-v2-ci-123-1',
    E2E_V2_LOCAL_PACING_FILE: '/runner/temp/squiroo-v2-ci-123-1.auth-pacing' };
  assert.equal(readV2Environment(local).ephemeral, true);
  assert.throws(() => readV2Environment({ ...local, E2E_V2_SUPABASE_URL: 'https://grwqgoxesnylbaicgrgu.supabase.co' }), /isolated test project/);
  assert.throws(() => readV2Environment({ ...local, GITHUB_ACTIONS: 'false' }), /isolated test project/);
  assert.throws(() => readV2Environment({ ...local, E2E_V2_TARGET: 'hosted' }), /isolated test project/);
  assert.throws(() => readV2Environment({ ...local, E2E_V2_LOCAL_PACING_FILE: '/tmp/other' }), /isolated test project/);
  assert.throws(() => readV2Environment({ ...local, E2E_V2_SUPABASE_SECRET_KEY: '', E2E_V2_FIXTURE_FILE: '/tmp/fictional.json' }), /disposable admin/);
});
