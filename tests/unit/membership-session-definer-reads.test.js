import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const sql=read('20270301_household_session_definer_reads.sql');
const sources={
  get_household_storage_contract:'20261217_storage_contract_gate.sql',
  get_restock_email_preference:'20261214_zzzzzzzzz_pet_restock_email.sql',
  set_restock_email_preference:'20261214_zzzzzzzzz_pet_restock_email.sql'
};
const body=(s,name)=>s.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION public\\.'+name+'\\([\\s\\S]*?\\n\\$\\$;'))?.[0]
  .replace(/^CREATE (?:OR REPLACE )?FUNCTION/,'CREATE FUNCTION');
const insertion="  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN\n"+
  "    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';\n  END IF;\n";

describe('legacy bootstrap and restock session floor',()=>{
  it.each(Object.keys(sources))('preserves %s without broadening permissions',name=>{
    const original=body(read(sources[name]),name);
    const guarded=body(sql,name);
    expect(guarded.split(insertion)).toHaveLength(2);
    expect(guarded.replace(insertion,'')).toBe(original);
    const gate=guarded.indexOf(insertion);
    expect(gate).toBeGreaterThan(guarded.indexOf('public.household_members'));
    if(name==='get_household_storage_contract'){
      expect(gate).toBeLessThan(guarded.indexOf('SELECT * INTO contract'));
    }else if(name==='get_restock_email_preference'){
      expect(gate).toBeLessThan(guarded.indexOf("RETURN jsonb_build_object('enabled'"));
    }else {
      expect(gate).toBeGreaterThan(guarded.indexOf('FOR KEY SHARE'));
      expect(gate).toBeLessThan(guarded.indexOf('IF p_enabled AND NOT EXISTS'));
      expect(gate).toBeLessThan(guarded.indexOf('INSERT INTO public.inventory_restock_email_preferences'));
    }
  });
  it('does not alter privileges or activate retirement',()=>{
    expect(sql).not.toMatch(/\b(?:GRANT|REVOKE)\b/u);
    expect(sql).not.toMatch(/INSERT INTO squiroo_mutation\.membership_retirements/iu);
    expect(sql).not.toContain('list_restock_email_candidates');
  });
});
