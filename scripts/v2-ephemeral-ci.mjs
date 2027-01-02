import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { readV2Environment } from '../e2e/v2/environment.mjs';
import { parseStatus } from '../e2e/v2/ephemeral-status.mjs';
import { testMembershipSessions } from './membership-session-prototype.mjs';
import { testWorkflowCutoff } from './membership-workflow-cutoff-prototype.mjs';
import { testManualShoppingBoundary } from './membership-manual-shopping-boundary.mjs';
import { testStockBoundary } from './membership-stock-boundary.mjs';
import { testStockTransferBoundary } from './membership-stock-transfer-boundary.mjs';
import { testRecipeCatalogBoundary } from './membership-recipe-catalog-boundary.mjs';
import { testPurchaseBoundary } from './membership-purchase-boundary.mjs';
import { testFreezerBoundary } from './membership-freezer-boundary.mjs';
import { testCookingBoundary } from './membership-cooking-boundary.mjs';
import { testShoppingBoundary } from './membership-shopping-boundary.mjs';
import { testKitchenBoundary } from './membership-kitchen-boundary.mjs';
import { testClientReconciliationBoundary } from './membership-client-reconciliation-cutoff.mjs';
import { testConsumptionRuleBoundary } from './membership-consumption-rule-cutoff.mjs';
import { testSettingsBoundary } from './membership-settings-cutoff.mjs';
import { testNotificationBoundary } from './membership-notification-cutoff.mjs';
import { testLifecycleLockOrder } from './membership-lifecycle-lock-order.mjs';
import { testMembershipReadMatrix } from './membership-read-matrix.mjs';
import { ephemeralArguments } from '../e2e/v2/ephemeral-arguments.mjs';
import { testAccountProfileExport } from './account-profile-export-ephemeral.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const template = join(root, 'e2e/v2/ephemeral-config.json');
const { workers, spec, full } = ephemeralArguments(process.argv.slice(2), readdirSync(join(root, 'e2e/v2')).map(name => 'e2e/v2/' + name));
const cliVersion = '3.7.0';
const runId = 'squiroo-v2-ci-' + process.env.GITHUB_RUN_ID + '-' + process.env.GITHUB_RUN_ATTEMPT;
if (process.env.CI !== 'true' || process.env.GITHUB_ACTIONS !== 'true' ||
    !/^squiroo-v2-ci-\d+-\d+$/u.test(runId) ||
    !process.env.RUNNER_TEMP?.startsWith('/') ||
    process.env.E2E_V2_SUPABASE_URL || process.env.E2E_V2_SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ACCESS_TOKEN) {
  throw new Error('Run only in the dedicated ephemeral GitHub Actions job, with no inherited hosted target or token.');
}
const workdir = join(process.env.RUNNER_TEMP, runId);
if (existsSync(workdir)) throw new Error('Refusing to reuse a local stack directory.');
mkdirSync(join(workdir, 'supabase'), { recursive: true, mode: 0o700 });
const config = JSON.parse(readFileSync(template, 'utf8'));
config.project_id = runId;
writeFileSync(join(workdir, 'supabase/config.jsonc'), JSON.stringify(config, null, 2), { mode: 0o600 });

const env = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => !/^(?:E2E_V2_|VITE_|PG|SUPABASE_)/iu.test(name)));
const args = ['npx', '--yes', 'supabase@' + cliVersion];

function command(bin, argv, options = {}) {
  const result = spawnSync(bin, argv, { cwd: workdir, env, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024, timeout: 600000, ...options });
  if (result.error || result.status !== 0) {
    // Surface database migration assertions without printing connection values
    // or raw CLI output. Only an ERROR line from the disposable schema is logged.
    if (bin === 'psql' && argv.includes('-f')) {
      const match = result.stderr?.split('\n').find(line => /ERROR:/.test(line));
      if (match) {
        const diagnostic = match.slice(match.indexOf('ERROR:')).slice(0, 300);
        if (!/password|token|secret|sb_(?:secret|publishable)|https?:\/\/|postgres(?:ql)?:\/\//iu.test(diagnostic)) {
          console.error(diagnostic);
        }
      }
    }
    throw new Error('Ephemeral CI command failed: ' + bin + ' ' + argv.slice(0, 3).join(' '));
  }
  return result.stdout ?? '';
}
function cli(...argv) {
  return command(args[0], [...args.slice(1), ...argv, '--workdir', workdir]);
}


const start = Date.now();
console.log('V2 run: ' + (full ? 'full desktop/mobile matrix' : 'focused ' + spec) + '; workers: ' + workers);
let started = false;
try {
  console.log('Starting isolated Supabase stack (no remote link).');
  // No API key, token or CLI status output makes it into the workflow log.
  cli('start', '--exclude', 'studio,imgproxy,postgres-meta,edge-runtime,logflare,vector,supavisor');
  started = true;
  const target = parseStatus(cli('status', '-o', 'env'));
  const pgEnv = { ...env, PGHOST: '127.0.0.1', PGPORT: '54322', PGDATABASE: 'postgres',
    PGUSER: 'postgres', PGPASSWORD: decodeURIComponent(target.db.password), PGCONNECT_TIMEOUT: '10' };
  const sql = (statement) => command('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', statement], { env: pgEnv }).trim();
  if (sql("select (to_regclass('public.households') is null and to_regclass('auth.users') is not null and to_regclass('storage.objects') is not null)::text") !== 'true') {
    throw new Error('Local service dependencies or empty application schema not verified.');
  }
  if (sql('select count(*) from auth.users') !== '0' || sql('select count(*) from storage.objects') !== '0') {
    throw new Error('Local stack is not empty.');
  }
  const migrations = readdirSync(join(root, 'supabase/migrations')).filter(name => /^\d{8}_.+\.sql$/u.test(name)).sort();
  if (!migrations.length || migrations[0] !== '20261208_baseline.sql') throw new Error('Invalid migration sequence.');
  // DB-03 has multiple SQL files with the same date prefix. The rehearsed
  // dependency order is inventory -> meal planning -> cooking/purchases,
  // then the remaining chronological files. Preserve the actual SQL; don't
  // use the CLI's duplicate-version migration tracker for this history.
  const inventory = '20261209_atomic_inventory.sql';
  const planning = '20261209_atomic_meal_planning.sql';
  const cooking = '20261209_atomic_cooking_purchases.sql';
  if (![inventory, planning, cooking].every(name => migrations.includes(name))) {
    throw new Error('Missing DB-03 migration in fresh-install chain.');
  }
  migrations.splice(migrations.indexOf(cooking), 1);
  migrations.splice(migrations.indexOf(planning) + 1, 0, cooking);
  const admin = createClient(target.url, target.secret, { auth: { persistSession: false, autoRefreshToken: false } });
  for (const name of migrations) {
    try {
      command('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', join(root, 'supabase/migrations', name)], { env: pgEnv });
    } catch (error) { throw new Error('Fresh isolated migration failed: ' + name, { cause: error }); }
    if (name === '20261208_baseline.sql') {
      // The next migration checks this documented installation prerequisite.
      // Use the private bucket's actual Storage API, never SQL metadata writes.
      const result = await admin.storage.createBucket('household-files', {
        public: false, fileSizeLimit: 5242880,
        allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
      });
      if (result.error) throw new Error('Private fixture bucket could not be created.');
      // Managed Supabase installations and the original SEC-04 migration
      // expect no direct client access to the identity sequence or schema
      // CREATE permission. A newly booted CLI stack grants these by default.
      // Reproduce those least-privilege prerequisites on this disposable
      // database only; the original migration and every RLS check stay intact.
      sql('REVOKE ALL PRIVILEGES ON SEQUENCE public.household_items_seq_seq FROM PUBLIC, anon, authenticated, service_role');
      sql('REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated, service_role');
      console.log('Baseline, private fixture bucket and least-privilege prerequisites ready.');
    }
  }
  sql("notify pgrst, 'reload schema'");
  console.log('Applied ' + migrations.length + ' migrations and created private fixture bucket (' + ((Date.now()-start)/1000).toFixed(1) + 's).');

  // Exercise the read-only membership cutoff inventory against the exact
  // fully migrated provider schema. Do not publish raw metadata rows.
  command('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f',
    join(root, 'scripts/audit-membership-cutover.sql')], { env: pgEnv });
  console.log('PASS: membership cutoff metadata inventory (read-only).');
  // The two oldest shared workflow bodies have multiple reviewed historical
  // migration-time patches. Fingerprint actual disposable catalog source
  // (not rows, function text, or credentials) for the next exact guard.
  const legacyFingerprints=sql("select string_agg(p.proname||'='||encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),',' order by case when p.proname='_apply_inventory_workflow' then 0 else 1 end) " +
    "from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.oid in " +
    "('public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure,'public.adjust_inventory_quantity(uuid,uuid,text,text,integer)'::regprocedure)");
  if (!/^_apply_inventory_workflow=[a-f0-9]{64},adjust_inventory_quantity=[a-f0-9]{64}$/u.test(legacyFingerprints)) {
    throw new Error('Legacy workflow source fingerprint inventory incomplete.');
  }
  console.log('Legacy workflow source fingerprints: '+legacyFingerprints);

  // The staged catalog field and membership cutoff must converge to the
  // same reviewed body, including the session guard, in the migrated stack.
  const catalogFingerprint=sql("select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc " +
    "where oid='public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)'::regprocedure");
  if (catalogFingerprint!=='d2503fc3f4729c12f6fdf7820ba66c35c55ce15654c6dc188312083876d68a3d') {
    throw new Error('Membership/catalog full-editor strict-scope source fingerprint mismatch.');
  }
  console.log('PASS: membership catalog full-editor source convergence.');



  // SQL regression scripts are destructive only to their own rolled-back
  // fixtures. Run before parallel browser workers while database is empty.
  for (const name of ['normalized_due_meal_plan.sql', 'normalized_consumption_daily_job.sql', 'normalized_shopping_recommendations.sql', 'normalized_linked_recipe_shopping.sql', 'normalized_measured_cooking.sql', 'normalized_recipe_labels.sql', 'budget_classification.sql', 'active_promotions.sql', 'normalized_pantry_stock_transfer.sql', 'delivery_invoice_purchase.sql', 'catalog_package_correction.sql', 'historical_package_correction.sql', 'household_invitation_lifecycle.sql', 'household_ownership_transfer.sql', 'household_private_realtime.sql', 'household_membership_mutation_boundary.sql', 'household_membership_settings_boundary.sql', 'household_membership_notification_boundary.sql', 'household_membership_attachment_boundary.sql', 'household_membership_cutoff_prototype.sql', 'household_manual_shopping_boundary.sql', 'household_strict_stock_boundary.sql', 'household_strict_stock_transfer_boundary.sql', 'beta_admission_hook.sql', 'account_profile_export.sql', 'account_closure_preflight.sql', 'recipe_cost_exclusions.sql', 'catalog_average_item_weight.sql', 'catalog_prepared_yield.sql', 'catalog_full_product_editor.sql', 'catalog_recipe_spoon_grams.sql', 'household_strict_recipe_catalog_boundary.sql', 'household_strict_purchase_boundary.sql', 'household_strict_freezer_boundary.sql', 'household_strict_cooking_boundary.sql', 'household_strict_shopping_boundary.sql', 'household_strict_kitchen_boundary.sql', 'household_strict_notification_boundary.sql', 'household_strict_settings_boundary.sql', 'household_strict_client_reconciliation_boundary.sql', 'household_strict_consumption_rule_boundary.sql']) {
    const output = command('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', join(root, 'supabase/tests', name)], { env: pgEnv });
    if (!output.includes('PASS:')) throw new Error('SQL fixture failed: ' + name);
    console.log('PASS: ' + name);
  }
  if (sql("select (to_regnamespace('squiroo_cutoff_test') is null)::text") !== 'true') {
    throw new Error('Membership cutoff prototype DDL survived rollback.');
  }
  const kitchenResult = command('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', join(root, 'supabase/tests', 'kitchen_storage_objects.sql')], { env: pgEnv });
  if (!kitchenResult.includes('PASS:')) throw new Error('Kitchen storage object SQL fixture failed.');
  console.log('PASS: kitchen_storage_objects.sql');
  const kitchenAutoResult = command('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', join(root, 'supabase/tests', 'kitchen_auto_locations.sql')], { env: pgEnv });
  if (!kitchenAutoResult.includes('PASS:')) throw new Error('Kitchen auto location SQL fixture failed.');
  console.log('PASS: kitchen_auto_locations.sql');
  if (sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' || sql('select count(*) from public.household_issued_invites') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' || sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' || sql('select count(*) from public.notification_preferences') !== '0' || sql('select count(*) from public.notification_personal_state') !== '0' || sql('select count(*) from squiroo_beta.admission') !== '0') throw new Error('SQL regression left fixture rows behind.');
  await testAccountProfileExport({target,admin,sql,runId});
  // Real Auth sessions and actual PostgREST authorization, scoped to the
  // disposable stack. The prototype is NOT a migration; remove all test
  // policies/schema before the ordinary browser matrix, even on failure.
  try {
    command('psql', ['-X','-q','-v','ON_ERROR_STOP=1','-f',
      join(root,'supabase/tests/household_membership_session_prototype_setup.sql')], { env:pgEnv });
    await testMembershipSessions({ target,sql,admin,runId });
    if (sql('select count(*) from auth.users') !== '0' ||
        sql('select count(*) from public.households') !== '0' ||
        sql('select count(*) from auth.sessions') !== '0' ||
        sql('select count(*) from squiroo_session_test.retirements') !== '0') {
      throw new Error('Membership session prototype left fixtures behind.');
    }
    console.log('PASS: membership session prototype (real Auth/PostgREST, fresh login, old refresh, sign-out, other household and cleanup).');
  } finally {
    sql("drop function if exists public.test_session_write_notification_preferences(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean); drop function if exists public.test_session_write_notification_state(uuid,uuid,text,text,timestamptz,timestamptz); drop policy if exists session_prototype_preferences on public.notification_preferences; drop policy if exists session_prototype_state on public.notification_personal_state; drop schema if exists squiroo_session_test cascade; notify pgrst, 'reload schema';");
  }
  if (sql("select (to_regnamespace('squiroo_session_test') is null and to_regprocedure('public.test_session_write_notification_preferences(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean)') is null and to_regprocedure('public.test_session_write_notification_state(uuid,uuid,text,text,timestamptz,timestamptz)') is null)::text") !== 'true') {
    throw new Error('Membership session prototype DDL survived teardown.');
  }
  // Repeat the same real Auth journey against the additive migration's
  // actual membership/join/scope/Storage boundaries, with no test RLS.
  await testMembershipSessions({ target,sql,admin,runId,boundary:true });
  if (sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from public.households') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' ||
      sql('select count(*) from storage.objects') !== '0' ||
      sql('select count(*) from squiroo_mutation.membership_retirements') !== '0') {
    throw new Error('Membership session boundary left fixtures behind.');
  }
  console.log('PASS: membership session boundary (real Auth, invitation, direct membership, scoped API, Storage and cleanup).');
  // The actual representative legacy definer body is temporarily guarded.
  // Restore exact source and remove all test-only endpoints before the matrix.
  try {
    command('psql',['-X','-q','-v','ON_ERROR_STOP=1','-f',
      join(root,'supabase/tests/household_membership_workflow_cutoff_setup.sql')],{env:pgEnv});
    await testWorkflowCutoff({target,sql,admin,runId});
    if (sql('select count(*) from public.households') !== '0' ||
        sql('select count(*) from auth.users') !== '0' ||
        sql('select count(*) from squiroo_workflow_test.markers') !== '0' ||
        sql('select count(*) from squiroo_mutation.operation_memberships') !== '0') {
      throw new Error('Membership workflow cutoff left fixtures behind.');
    }
    console.log('PASS: membership workflow cutoff (actual definer, exact pooled backend reuse, receipt replay, rollback, legacy home and cleanup).');
  } finally {
    command('psql',['-X','-q','-v','ON_ERROR_STOP=1','-f',
      join(root,'supabase/tests/household_membership_workflow_cutoff_teardown.sql')],{env:pgEnv});
  }
  if (sql("select (to_regnamespace('squiroo_workflow_test') is null and to_regprocedure('public.test_scoped_shopping_cutoff(uuid,uuid,uuid,jsonb)') is null and to_regprocedure('public.test_unscoped_shopping_cutoff(uuid,uuid,jsonb)') is null)::text") !== 'true') {
    throw new Error('Membership workflow cutoff prototype survived teardown.');
  }
  await testManualShoppingBoundary({target,sql,admin,runId});
  if (sql('select count(*) from public.households') !== '0' ||
      sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' ||
      sql('select count(*) from squiroo_mutation.manual_shopping_scopes') !== '0' ||
      sql('select count(*) from squiroo_mutation.strict_manual_shopping_homes') !== '0') {
    throw new Error('Membership manual shopping boundary left fixtures behind.');
  }
  console.log('PASS: membership manual shopping boundary (five real Auth workflows, direct denial, replay, other home and cleanup).');
  await testStockBoundary({target,sql,admin,runId});
  if (sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' ||
      sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' ||
      sql('select count(*) from squiroo_mutation.stock_scopes') !== '0' || sql('select count(*) from squiroo_mutation.strict_stock_homes') !== '0') {
    throw new Error('Membership strict stock boundary left fixtures behind.');
  }
  console.log('PASS: membership strict stock boundary (five real Auth workflows, fresh/old direct denial, replay, other home and cleanup).');
  await testStockTransferBoundary({target,sql,admin,runId});
  if (sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' ||
      sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' ||
      sql('select count(*) from public.inventory_operations') !== '0' || sql('select count(*) from public.household_storage_v2_transactions') !== '0' ||
      sql('select count(*) from squiroo_mutation.stock_scopes') !== '0' || sql('select count(*) from squiroo_mutation.strict_stock_homes') !== '0') {
    throw new Error('Membership strict transfer boundary left fixtures behind.');
  }
  console.log('PASS: membership strict stock transfer boundary (real Auth pantry and freezer placement, fresh/old direct denial, replay, rollback, other home and cleanup).');
  await testRecipeCatalogBoundary({target,sql,admin,runId});
  if (sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' ||
      sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' || sql('select count(*) from public.inventory_operations') !== '0' ||
      sql('select count(*) from public.household_storage_v2_transactions') !== '0' || sql('select count(*) from squiroo_mutation.stock_scopes') !== '0' ||
      sql('select count(*) from squiroo_mutation.strict_stock_homes') !== '0') {
    throw new Error('Membership strict recipe/catalog boundary left fixtures behind.');
  }
  console.log('PASS: membership strict recipe/catalog boundary (real Auth fresh/old denial, recipe edit, assignment, product metadata, replay and cleanup).');
  await testPurchaseBoundary({target,sql,admin,runId});
  if (sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' ||
      sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' || sql('select count(*) from public.inventory_operations') !== '0' ||
      sql('select count(*) from public.household_storage_v2_transactions') !== '0' || sql('select count(*) from squiroo_mutation.stock_scopes') !== '0' ||
      sql('select count(*) from squiroo_mutation.strict_stock_homes') !== '0') {
    throw new Error('Membership strict purchase/expense boundary left fixtures behind.');
  }
  console.log('PASS: membership strict purchase/expense boundary (real Auth fresh/old denial, registration, cart confirmation, correction, void, replay and cleanup).');
  await testFreezerBoundary({target,sql,admin,runId});
  if (sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' ||
      sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' || sql('select count(*) from public.inventory_operations') !== '0' ||
      sql('select count(*) from public.household_storage_v2_transactions') !== '0' || sql('select count(*) from squiroo_mutation.stock_scopes') !== '0' ||
      sql('select count(*) from squiroo_mutation.strict_stock_homes') !== '0') {
    throw new Error('Membership strict freezer boundary left fixtures behind.');
  }
  console.log('PASS: membership strict freezer boundary (real Auth fresh/old denial, layout, creation, adjustment, relocation, ingredient edit, clear, replay and cleanup).');
  await testCookingBoundary({target,sql,admin,runId});
  if (sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' ||
      sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' || sql('select count(*) from public.inventory_operations') !== '0' ||
      sql('select count(*) from public.household_storage_v2_transactions') !== '0' || sql('select count(*) from squiroo_mutation.stock_scopes') !== '0' ||
      sql('select count(*) from squiroo_mutation.strict_stock_homes') !== '0') {
    throw new Error('Membership strict cooking boundary left fixtures behind.');
  }
  console.log('PASS: membership strict cooking boundary (real Auth fresh/old denial, slot, cooking, recook, dated plan, future no-op, history, replay and cleanup).');
  await testShoppingBoundary({target,sql,admin,runId});
  if (sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' ||
      sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' || sql('select count(*) from public.inventory_operations') !== '0' ||
      sql('select count(*) from public.household_storage_v2_transactions') !== '0' || sql('select count(*) from squiroo_mutation.stock_scopes') !== '0' ||
      sql('select count(*) from squiroo_mutation.strict_stock_homes') !== '0') {
    throw new Error('Membership strict shopping boundary left fixtures behind.');
  }
  console.log('PASS: membership strict shopping boundary (real Auth fresh/old denial, shortages, promotion, recommendations, visibility, restock alias and check, replay and cleanup).');
  await testKitchenBoundary({target,sql,admin,runId});
  if (sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' ||
      sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' || sql('select count(*) from public.inventory_operations') !== '0' ||
      sql('select count(*) from public.household_storage_v2_transactions') !== '0' || sql('select count(*) from squiroo_mutation.stock_scopes') !== '0' ||
      sql('select count(*) from squiroo_mutation.strict_stock_homes') !== '0') {
    throw new Error('Membership strict kitchen boundary left fixtures behind.');
  }
  console.log('PASS: membership strict kitchen boundary (real Auth fresh/old denial, location, rename, plain layout, nested auto locations, child receipt non-adoption, replay and cleanup).');
  await testNotificationBoundary({target,sql,admin,runId});
  if (sql('select count(*) from public.notification_preferences')!=='0'||sql('select count(*) from public.notification_personal_state')!=='0'||sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' ||
      sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' || sql('select count(*) from public.inventory_operations') !== '0' ||
      sql('select count(*) from public.household_storage_v2_transactions') !== '0' || sql('select count(*) from squiroo_mutation.stock_scopes') !== '0' ||
      sql('select count(*) from squiroo_mutation.strict_stock_homes') !== '0') {
    throw new Error('Membership strict notification boundary left fixtures behind.');
  }
  console.log('PASS: membership strict notification boundary (real Auth fresh/old denial, direct table writes, typed preferences/state, cascade and privacy, replay and cleanup).');
  await testSettingsBoundary({target,sql,admin,runId});
  for (const table of ['public.household_food_budget','public.active_promotions','public.inventory_restock_email_preferences','auth.users','auth.sessions','public.households','public.household_members','squiroo_mutation.membership_retirements','squiroo_mutation.stock_scopes','squiroo_mutation.strict_stock_homes']) {
    if (sql('select count(*) from '+table)!=='0') throw new Error('Membership strict settings boundary left fixtures behind: '+table);
  }
  console.log('PASS: membership strict settings boundary (real Auth fresh/old denial, budget, promotion, personal email preferences, revision replay and cleanup).');
  await testClientReconciliationBoundary({target,sql,admin,runId});
  for (const table of ['public.inventory_consumption_rules','public.inventory_restock_episodes','public.inventory_consumption_daily_runs','public.household_storage_v2_transactions','auth.users','auth.sessions','public.households','public.household_members','squiroo_mutation.membership_retirements','squiroo_mutation.stock_scopes','squiroo_mutation.strict_stock_homes']) {
    if (sql('select count(*) from '+table)!=='0') throw new Error('Membership strict client reconciliation boundary left fixtures behind: '+table);
  }
  console.log('PASS: membership strict client reconciliation boundary (real Auth fresh/old denial, actual deduction and repeat, unrelated compatibility, worker ACL and cleanup).');
  await testConsumptionRuleBoundary({target,sql,admin,runId});
  for (const table of ['public.inventory_consumption_rules','public.inventory_restock_episodes','public.household_storage_v2_transactions','auth.users','auth.sessions','public.households','public.household_members','squiroo_mutation.membership_retirements','squiroo_mutation.stock_scopes','squiroo_mutation.strict_stock_homes']) {
    if (sql('select count(*) from '+table)!=='0') throw new Error('Membership strict rule boundary left fixtures behind: '+table);
  }
  console.log('PASS: membership strict consumption rules (real Auth fresh/old denial, actual scoped save/delete, unit/revision CAS, settlement, unmarked compatibility and cleanup).');
  await testLifecycleLockOrder({target,sql,admin,runId,pgEnv});
  if (sql('select count(*) from public.households') !== '0' || sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from auth.sessions') !== '0' || sql('select count(*) from public.household_members') !== '0') {
    throw new Error('Membership lifecycle lock order left fixtures behind.');
  }
  console.log('PASS: membership lifecycle lock order (retire-first and transfer-first real blocked calls, owner FK and cleanup).');
  await testMembershipReadMatrix({target,sql,admin,runId});
  for (const table of ['auth.users','auth.sessions','public.households','public.household_members',
    'squiroo_mutation.membership_retirements','public.household_items','public.household_food_budget',
    'public.active_promotions','public.inventory_consumption_rules','public.normalized_catalog_offers',
    'public.normalized_shopping_recommendations','public.normalized_expense_voids','public.inventory_restock_episodes',
    'public.household_data']) {
    if (sql('select count(*) from '+table) !== '0') throw new Error('Membership read matrix left fixtures behind: '+table);
  }
  console.log('PASS: membership read matrix (nonempty real V2/V1 data; old and refreshed sessions denied after readmission, fresh/other-home reads and cleanup).');
  const testEnv = {
    ...env, E2E_V2_TARGET: 'ephemeral-ci', E2E_V2_LOCAL_RUN_ID: runId,
    E2E_V2_LOCAL_PACING_FILE: join(process.env.RUNNER_TEMP, runId + '.auth-pacing'),
    E2E_V2_SUPABASE_URL: target.url, E2E_V2_SUPABASE_PUBLISHABLE_KEY: target.publishable,
    E2E_V2_SUPABASE_SECRET_KEY: target.secret, E2E_V2_SESSION_MODE: 'fixture',
    E2E_V2_WORKERS: workers, E2E_V2_REQUIRED_MATRIX: full ? '1' : '0'
  };
  readV2Environment(testEnv);
  // Real fixture credentials are scoped to this throwaway runner. Mask the
  // generated credentials before spawning Playwright. Only the public key
  // enters Vite's browser environment via the existing Playwright config.
  console.log('::add-mask::' + target.secret);
  console.log('::add-mask::' + target.publishable);
  const tests = spawnSync('npm', ['run', 'test:e2e:v2', ...(full ? [] : ['--', spec.replaceAll('.', '\\.') + '$'])], {
    cwd: root, env: testEnv, stdio: 'inherit', timeout: 1200000
  });
  if (tests.error || tests.status !== 0) throw new Error('Ephemeral authenticated validation failed.');
  if (sql('select count(*) from public.households') !== '0' ||
      sql('select count(*) from auth.users') !== '0' ||
      sql('select count(*) from storage.objects') !== '0' ||
      sql('select count(*) from public.household_issued_invites') !== '0' || sql('select count(*) from squiroo_mutation.operation_memberships') !== '0' || sql('select count(*) from squiroo_mutation.membership_retirements') !== '0' || sql('select count(*) from public.notification_preferences') !== '0' || sql('select count(*) from public.notification_personal_state') !== '0') throw new Error('Fixture teardown did not remove all synthetic records.');
  console.log('PASS: all v2 fixtures cleaned from ephemeral stack.');
  console.log('Ephemeral setup + SQL + browser wall time (s): ' + ((Date.now()-start)/1000).toFixed(1));
} finally {
  // No linked project; Supabase stop only removes this generated local stack.
  // If start failed part-way, still attempt its own stack cleanup.
  try { cli('stop', '--project-id', runId, '--no-backup'); }
  catch {
    // Surface teardown failure without hiding the matrix exit status.
    process.exitCode = 1;
    console.error(started ? 'Local stack stop failed.' : 'Local partial stack cleanup could not be confirmed.');
  }
  rmSync(workdir, { recursive: true, force: true });
  for (const suffix of ['', '.lock']) rmSync(join(process.env.RUNNER_TEMP, runId + '.auth-pacing' + suffix), { force: true });
}
