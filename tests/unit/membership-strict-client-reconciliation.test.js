import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe,expect,it } from 'vitest';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const expansion=read('20270322_household_strict_client_reconciliation_cutoff.sql');
const hash=text=>createHash('sha256').update(text,'utf8').digest('hex');
function body(source,name){
  const found=source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION '+name.replaceAll('.','\\.')+'\\('));
  const text=source.slice(found.index),match=text.match(/\bAS\s+(\$\w*\$)/iu);
  return text.slice(match.index+match[0].length,text.indexOf(match[1],match.index+match[0].length));
}
describe('strict client reconciliation',()=>{
  it('pins exact original and worker bodies without changing server worker grants or cron',()=>{
    for(const [file,name] of [
      ['20270227_household_membership_session_boundary.sql','squiroo_mutation.lock_scope'],
      ['20270302_household_session_definer_settings.sql','public.reconcile_inventory_consumption'],
      ['20270223_household_membership_mutation_boundary.sql','public.reconcile_membership_inventory_consumption'],
      ['20261223_storage_v2_consumption.sql','public._process_inventory_consumption_and_restock'],
      ['20261214_zzzzzzzz_pet_consumption_daily_job.sql','public.run_daily_inventory_consumption'],
    ]) expect(expansion).toContain("'"+hash(body(read(file),name))+"'");
    expect(expansion).not.toMatch(/CREATE (?:OR REPLACE )?FUNCTION public\.(?:_process_inventory_consumption|run_daily_inventory_consumption)|cron\.schedule|cron\.unschedule/u);
    expect(expansion).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.(?:_process_inventory_consumption|run_daily_inventory_consumption)/u);
  });
  it('validates membership before the unchanged worker loop and prohibits unscoped calls',()=>{
    const core=body(expansion,'squiroo_mutation.reconcile_consumption_internal');
    const guard=core.match(/ {2}IF p_scoped IS DISTINCT FROM true AND EXISTS\(SELECT 1 FROM squiroo_mutation.strict_stock_homes[^\n]+\n {4}RAISE EXCEPTION[^\n]+\n {2}END IF;\n/u)[0];
    const lock=core.match(/ {2}-- Preserve the client\/worker lock order[^\n]+\n {2}PERFORM 1 FROM public.household_storage_contracts[^\n]+\n/u)[0];
    expect(core.replace(guard,'').replace(lock,'')).toBe(body(read('20270302_household_session_definer_settings.sql'),'public.reconcile_inventory_consumption'));
    expect(core.indexOf('allow_membership_session')).toBeLessThan(core.indexOf(lock));
    expect(core.indexOf(guard)).toBeLessThan(core.indexOf('FOR target IN'));
    const scoped=body(expansion,'squiroo_mutation.reconcile_consumption_scoped');
    expect(scoped.indexOf('lock_scope(p_household_id,p_membership_id,NULL)')).toBeLessThan(scoped.indexOf('reconcile_consumption_internal(p_household_id,true)'));
    expect(body(expansion,'public.reconcile_inventory_consumption')).toContain('reconcile_consumption_internal(p_household_id,false)');
    expect(expansion).toContain('REVOKE ALL ON FUNCTION squiroo_mutation.reconcile_consumption_internal(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role');
    expect(expansion).not.toMatch(/GRANT EXECUTE ON FUNCTION squiroo_mutation\.reconcile_consumption_internal|INSERT INTO squiroo_mutation\.(?:strict_stock_homes|stock_scopes|membership_retirements)|DELETE FROM public\.household_members/u);
  });
});
