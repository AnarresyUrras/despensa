import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe,expect,it } from 'vitest';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const expansion=read('20270324_household_strict_consumption_rule_cutoff.sql');
const original=read('20270302_household_session_definer_settings.sql');
const typed=read('20270224_household_membership_settings_boundary.sql');
const hash=text=>createHash('sha256').update(text,'utf8').digest('hex');
function body(source,name){
  const match=source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION '+name.replaceAll('.','\\.')+'\\('));
  const text=source.slice(match.index),delimiter=text.match(/\bAS\s+(\$\w*\$)/iu);
  return text.slice(delimiter.index+delimiter[0].length,text.indexOf(delimiter[1],delimiter.index+delimiter[0].length));
}
const cases=[['save_inventory_consumption_rule','save_consumption_rule_internal'],['save_inventory_consumption_rule_checked','save_consumption_rule_checked_internal'],['delete_inventory_consumption_rule','delete_consumption_rule_internal']];
const gate=/ {2}IF p_scoped IS DISTINCT FROM true AND EXISTS\(SELECT 1 FROM squiroo_mutation.strict_stock_homes[^\n]+\n {4}RAISE EXCEPTION[^\n]+\n {2}END IF;\n/u;
describe('strict consumption rule cutoff',()=>{
  it('pins exact old source and worker grants without changing worker, legacy hook, or cron',()=>{
    const fixed=[
      ['20270227_household_membership_session_boundary.sql','squiroo_mutation.lock_scope'],
      ['20261223_storage_v2_consumption.sql','public._process_inventory_consumption'],
      ['20261223_storage_v2_consumption.sql','public._process_inventory_consumption_and_restock'],
      ['20261214_zzzzzzzz_pet_consumption_daily_job.sql','public.run_daily_inventory_consumption'],
      ['20261214_zzzzz_pet_consumption_product_form.sql','public._finish_product_consumption_change'],
    ];
    for(const [file,name] of fixed){
      const digest=hash(body(read(file),name));expect(expansion.split(digest)).toHaveLength(3);
    }
    for(const [name] of cases)expect(expansion).toContain("'"+hash(body(original,'public.'+name))+"'");
    for(const name of ['membership_save_inventory_consumption_rule_checked','membership_delete_inventory_consumption_rule'])expect(expansion).toContain("'"+hash(body(typed,'public.'+name))+"'");
    expect(expansion).not.toMatch(/CREATE (?:OR REPLACE )?FUNCTION public\.(?:_process_inventory_consumption|run_daily_inventory_consumption|_finish_product_consumption_change)|cron\.schedule|cron\.unschedule/u);
    expect(expansion).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.(?:_process_inventory_consumption|run_daily_inventory_consumption|_finish_product_consumption_change)/u);
  });
  it('moves exact bodies into non-executable private cores and preserves order before marker, stock, settlement and missing-delete return',()=>{
    for(const [legacy,internal] of cases){
      const core=body(expansion,'squiroo_mutation.'+internal),match=core.match(gate)[0];
      expect(core.indexOf('allow_membership_session')).toBeLessThan(core.indexOf(match));
      expect(core.indexOf('FOR SHARE')).toBeLessThan(core.indexOf(match));
      expect(core.indexOf('FOR NO KEY UPDATE')).toBeLessThan(core.indexOf(match));
      expect(core.indexOf(match)).toBeLessThan(core.indexOf('FROM public.household_items'));
      if(core.includes('owns_marker THEN'))expect(core.indexOf(match)).toBeLessThan(core.indexOf('INSERT INTO public.household_storage_v2_transactions'));
      const normalized=core.replace(gate,'').replace('squiroo_mutation.save_consumption_rule_internal(p_household_id,p_stock_id,p_expected_revision,p_rule,p_scoped)','public.save_inventory_consumption_rule(p_household_id,p_stock_id,p_expected_revision,p_rule)');
      expect(normalized).toBe(body(original,'public.'+legacy));
      expect(body(expansion,'public.'+legacy)).toMatch(/,false\);/u);
      expect(expansion).toContain('REVOKE ALL ON FUNCTION squiroo_mutation.'+internal+'(');
      expect(expansion).not.toContain('GRANT EXECUTE ON FUNCTION squiroo_mutation.'+internal+'(');
      expect(expansion).toContain("'"+hash(core)+"'");
    }
    expect(expansion).not.toMatch(/INSERT INTO squiroo_mutation\.(?:strict_stock_homes|stock_scopes|membership_retirements)|DELETE FROM public\.household_members/u);
  });
  it('only admits the checked scoped save and scoped delete after live member lock; no unchecked scoped API',()=>{
    for(const [facade,scope,core] of [['membership_save_inventory_consumption_rule_checked','save_consumption_rule_checked_scoped','save_consumption_rule_checked_internal'],['membership_delete_inventory_consumption_rule','delete_consumption_rule_scoped','delete_consumption_rule_internal']]){
      expect(body(expansion,'public.'+facade)).toContain('squiroo_mutation.'+scope+'(');
      const scoped=body(expansion,'squiroo_mutation.'+scope);
      expect(scoped.indexOf('lock_scope(p_household_id,p_membership_id,NULL)')).toBeLessThan(scoped.indexOf('squiroo_mutation.'+core+'('));
      expect(scoped).toMatch(/,true\);/u);
    }
    expect(expansion).not.toContain('save_consumption_rule_scoped(');
    expect(body(expansion,'squiroo_mutation.save_consumption_rule_checked_internal')).toContain('squiroo_mutation.save_consumption_rule_internal(p_household_id,p_stock_id,p_expected_revision,p_rule,p_scoped)');
    expect(expansion).toContain('relrowsecurity');expect(expansion).toContain("'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'");
  });
});
