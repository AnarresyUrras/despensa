import assert from 'node:assert/strict';
import test from 'node:test';
import { parseStatus } from './ephemeral-status.mjs';

const status = [
  'API_URL="http://127.0.0.1:54321"',
  'DB_URL="postgresql://postgres:fictional@127.0.0.1:54322/postgres"',
  'PUBLISHABLE_KEY="sb_publishable_fictional"',
  'SECRET_KEY="sb_secret_fictional"',
  'JWT_SECRET="not-read-or-returned"'
].join('\n');

test('only exact loopback CLI status is accepted', () => {
  const local = parseStatus(status);
  assert.equal(local.url, 'http://127.0.0.1:54321');
  assert.equal(local.db.hostname, '127.0.0.1');
  assert.equal(local.db.port, '54322');
  assert.equal(Object.keys(local).join(','), 'url,publishable,secret,db');
  for (const bad of [
    status.replace('http://127.0.0.1:54321', 'https://grwqgoxesnylbaicgrgu.supabase.co'),
    status.replace('@127.0.0.1:54322', '@db.grwqgoxesnylbaicgrgu.supabase.co:5432'),
    status.replace('/postgres"', '/different"'),
    status.replace('54322', '5432'),
    status.replace('sb_publishable_fictional', 'sb_secret_fictional'),
    status + '\nAPI_URL="http://127.0.0.1:54321"',
    status.replace('postgres:fictional', 'other:fictional')
  ]) assert.throws(() => parseStatus(bad));
});
