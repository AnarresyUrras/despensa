import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { withCloudHouseholds } from './fixtures.mjs';

await withCloudHouseholds(process.env, createClient, async ({ a, b, c, shared, isolated }) => {
  for (const [user, expected] of [[a, shared.id], [b, shared.id], [c, isolated.id]]) {
    const { data, error } = await user.client.from('households').select('id');
    assert.equal(error, null);
    assert.deepEqual(data.map(row => row.id), [expected]);
  }
  console.log('PASS: Three authenticated users and isolated household membership');
});
console.log('PASS: Fixture user cleanup accepted by Auth API');
