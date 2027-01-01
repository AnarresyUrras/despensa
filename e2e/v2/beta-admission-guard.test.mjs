import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/beta-admission-ephemeral.mjs', import.meta.url));
const safeEnv = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => !/^(?:E2E_V2_|VITE_|PG|SUPABASE_|CI$|GITHUB_|RUNNER_TEMP$)/iu.test(name)));
const simulated = { ...safeEnv, CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', RUNNER_TEMP: '/tmp/fictional' };
for (const [label, env] of [
  ['a regular local invocation', safeEnv],
  ['a hosted API URL', { ...simulated, E2E_V2_SUPABASE_URL: 'https://fictional.example.invalid' }],
  ['an inherited hosted project token', { ...simulated, SUPABASE_ACCESS_TOKEN: 'fictional' }],
  ['an inherited elevated key', { ...simulated, E2E_V2_SUPABASE_SECRET_KEY: 'fictional' }],
  ['an invalid runner identity', { ...simulated, GITHUB_RUN_ID: '../bad' }]
]) {
  test('beta Auth runner refuses ' + label, () => {
    const run = spawnSync(process.execPath, [script], { env, encoding: 'utf8', timeout: 5000 });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Run only in dedicated ephemeral GitHub Actions/);
    assert.equal(run.stdout, '');
  });
}
