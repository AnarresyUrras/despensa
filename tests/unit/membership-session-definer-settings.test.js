import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const sql=read('20270302_household_session_definer_settings.sql');
const sources={
  save_household_food_budget:'20270211_budget_classification.sql',
  save_active_promotion:'20270212_active_promotions.sql',
  save_inventory_consumption_rule:'20261223_z_storage_v2_consumption_rules.sql',
  delete_inventory_consumption_rule:'20261223_z_storage_v2_consumption_rules.sql',
  save_inventory_consumption_rule_checked:'20270120_normalized_consumption_rule_checked_unit.sql',
  reconcile_inventory_consumption:'20261214_zzzzzz_pet_restock_episodes.sql'
};
const body=(s,name)=>s.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION public\\.'+name+'\\([\\s\\S]*?\\bAS (\\$[a-z]*\\$)[\\s\\S]*?\\1;'))?.[0]
  .replace(/^CREATE (?:OR REPLACE )?FUNCTION/,'CREATE FUNCTION');
const insertion="  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN\n"+
  "    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';\n  END IF;\n";

describe('legacy settings session floor',()=>{
  it.each(Object.keys(sources))('preserves %s with only a checked membership floor',name=>{
    const original=body(read(sources[name]),name);
    const guarded=body(sql,name);
    expect(guarded.split(insertion)).toHaveLength(2);
    expect(guarded.replace(insertion,'')).toBe(original);
    const gate=guarded.indexOf(insertion);
    expect(gate).toBeGreaterThan(guarded.indexOf('FOR KEY SHARE'));
    expect(gate).toBeLessThan(guarded.indexOf('FOR NO KEY UPDATE'));
  });
  it('does not alter privileges or the service-only daily worker',()=>{
    expect(sql).not.toMatch(/\b(?:GRANT|REVOKE)\b/u);
    expect(sql).not.toMatch(/INSERT INTO squiroo_mutation\.membership_retirements/iu);
    expect(sql).not.toContain('CREATE OR REPLACE FUNCTION public.run_daily_inventory_consumption');
  });
});
