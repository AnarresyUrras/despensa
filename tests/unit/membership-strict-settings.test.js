import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe,expect,it } from 'vitest';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const expansion=read('20270321_household_strict_settings_cutoff.sql');
const session=read('20270227_household_membership_session_boundary.sql');
const prior=read('20270224_household_membership_settings_boundary.sql');
const hash=text=>createHash('sha256').update(text,'utf8').digest('hex');
function body(source,name){
  const found=source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION '+name.replaceAll('.','\\.')+'\\('));
  const text=source.slice(found.index),match=text.match(/\bAS\s+(\$\w*\$)/iu);
  return text.slice(match.index+match[0].length,text.indexOf(match[1],match.index+match[0].length));
}
describe('strict household settings boundary',()=>{
  it('pins each exact original, scoped facade and replacement, and preserves original business body',()=>{
    for(const [name,file] of [
      ['save_household_food_budget','20270302_household_session_definer_settings.sql'],
      ['save_active_promotion','20270302_household_session_definer_settings.sql'],
      ['set_restock_email_preference','20270301_household_session_definer_reads.sql'],
    ]){
      const original=body(read(file),'public.'+name);
      const oldTyped=body(prior,'public.membership_'+name);
      const typed=body(expansion,'public.membership_'+name);
      const legacy=body(expansion,'public.'+name);
      const core=body(expansion,'squiroo_mutation.'+name+'_internal');
      const scoped=body(expansion,'squiroo_mutation.'+name+'_internal_scoped');
      for(const src of [original,oldTyped,typed,legacy,core,scoped])expect(expansion).toContain("'"+hash(src)+"'");
      const added=core.match(/ {2}IF p_scoped IS DISTINCT FROM true AND EXISTS\(SELECT 1 FROM squiroo_mutation.strict_stock_homes[^\n]+\n {4}RAISE EXCEPTION[^\n]+\n {2}END IF;\n/u)[0];
      const prefLocks=core.match(/ {2}-- Keep legacy preference semantics[^\n]+\n {2}-- but serialize[^\n]+\n {2}PERFORM 1 FROM public.household_storage_contracts[^\n]+\n {2}PERFORM 1 FROM public.households[^\n]+\n/u)?.[0];
      expect(core.replace(added,'').replace(prefLocks??'\0','')).toBe(original);
      expect(typed).toContain('RETURN squiroo_mutation.'+name+'_internal_scoped(p_household_id,p_membership_id,');
      expect(scoped.indexOf('PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL)')).toBeLessThan(scoped.indexOf('RETURN squiroo_mutation.'));
      expect(scoped).toMatch(/,true\);/u);
      expect(legacy).toMatch(/,false\);/u);
      expect(core.indexOf('allow_membership_session')).toBeLessThan(core.indexOf(added));
      expect(core.indexOf('FOR NO KEY UPDATE')).toBeLessThan(core.indexOf(added));
      expect(expansion).toMatch(new RegExp('REVOKE ALL ON FUNCTION squiroo_mutation\\.'+name+'_internal\\([^;]+FROM PUBLIC,anon,authenticated,service_role'));
      expect(expansion).not.toMatch(new RegExp('GRANT EXECUTE ON FUNCTION squiroo_mutation\\.'+name+'_internal\\('));
    }
    expect(expansion).toContain("'"+hash(body(session,'squiroo_mutation.lock_scope'))+"'");
  });
  it('keeps strict state dormant and worker, invitation, transfer, reconciliation and reads untouched',()=>{
    expect(expansion).toContain('Settings cutoff requires dormant scope registries');
    expect(expansion).not.toMatch(/INSERT INTO squiroo_mutation\.(?:strict_stock_homes|stock_scopes|membership_retirements)|DELETE FROM public\.household_members/u);
    expect(expansion).not.toMatch(/CREATE (?:OR REPLACE )?FUNCTION public\.(?:reserve_restock_email|list_restock_email_candidates|reconcile_inventory_consumption|change_household_invitation|transfer_household_ownership|get_)/u);
  });
});
