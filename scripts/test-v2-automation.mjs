import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { V2_TEST_SUPABASE_URL } from '../e2e/v2/environment.mjs';

export function isolatedDatabaseEnv(raw, parentEnv = process.env) {
  const ref = new URL(V2_TEST_SUPABASE_URL).hostname.split('.')[0];
  const target = new URL(raw);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) &&
    target.pathname === '/squiroo_v2_test';
  const user = decodeURIComponent(target.username);
  const direct = target.hostname === `db.${ref}.supabase.co` && user === 'postgres';
  const pool = /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/u.test(target.hostname) &&
    user === `postgres.${ref}`;
  if (!['postgres:', 'postgresql:'].includes(target.protocol) || target.search || target.hash || !user ||
      !(local || ((direct || pool) && target.pathname === '/postgres' && target.password))) {
    throw new Error('Use the allowlisted Supabase test database or a local database named squiroo_v2_test.');
  }
  // Do not let inherited libpq settings override the target or route credentials.
  const env = Object.fromEntries(Object.entries(parentEnv).filter(([key]) =>
    !/^(?:PG|E2E_V2_)/iu.test(key)));
  return { ...env, PGHOST: target.hostname.replace(/^\[|\]$/gu, ''), PGPORT: target.port || '5432',
    PGDATABASE: target.pathname.slice(1), PGUSER: user, PGPASSWORD: decodeURIComponent(target.password),
    PGCONNECT_TIMEOUT: '10', PGSSLMODE: local ? 'prefer' : 'verify-full',
    ...(local ? {} : { PGSSLROOTCERT: 'system' }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let env;
  try { env = isolatedDatabaseEnv(process.env.E2E_V2_DATABASE_URL); }
  catch {
    console.error('E2E_V2_DATABASE_URL must point to the approved, empty test database. Do not use production.');
    process.exitCode = 1;
  }
  if (env) {
    for (const file of ['normalized_due_meal_plan.sql', 'normalized_consumption_daily_job.sql', 'normalized_shopping_recommendations.sql']) {
      const result = spawnSync('psql', ['-X', '-w', '-v', 'ON_ERROR_STOP=1', '-f',
        fileURLToPath(new URL('../supabase/tests/'+file, import.meta.url))], { env, stdio: 'inherit', timeout: 60000 });
      if (result.status !== 0) {
        if (result.error) console.error('Could not run automation SQL tests. Install psql 17+ and check connectivity.');
        process.exitCode = result.status || 1;
        break;
      }
    }
  }
}
