import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCloudEnvironment, TEST_SUPABASE_URL } from './environment.mjs';

const valid = { E2E_SUPABASE_URL: TEST_SUPABASE_URL, E2E_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture' };
test('accepts only the approved project and a publishable key', () => {
  assert.deepEqual(readCloudEnvironment(valid), { url: TEST_SUPABASE_URL, key: valid.E2E_SUPABASE_PUBLISHABLE_KEY });
});
for (const url of [undefined, '', 'https://production.supabase.co', `${TEST_SUPABASE_URL}/`, `${TEST_SUPABASE_URL}.example.com`]) {
  test(`rejects unapproved URL: ${url}`, () => assert.throws(() => readCloudEnvironment({ ...valid, E2E_SUPABASE_URL: url })));
}
for (const key of [undefined, '', 'sb_secret_fixture', 'legacy.jwt.token']) {
  test(`rejects non-publishable key: ${key}`, () => assert.throws(() => readCloudEnvironment({ ...valid, E2E_SUPABASE_PUBLISHABLE_KEY: key })));
}
