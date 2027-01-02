import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isNormalizedInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const source=readFileSync(new URL('../../src/services/inventoryWorkflows.js',import.meta.url),'utf8');
const sql=read('20270228_household_manual_shopping_cutoff.sql');
const sources={
  add_normalized_manual_shopping_item:'20270108_normalized_manual_shopping_add.sql',
  edit_normalized_manual_shopping_item:'20270110_normalized_manual_shopping_edit.sql',
  set_normalized_manual_shopping_checked:'20270208_recipe_shopping_cart.sql',
  delete_normalized_manual_shopping_item:'20270206_linked_recipe_shopping.sql',
  clear_normalized_completed_shopping_items:'20270112_normalized_shopping_completed_cleanup.sql'
};
const names=Object.keys(sources);
const body=(s,name)=>s.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION public\\.'+name+'\\([\\s\\S]*?\\n\\$\\$;'))?.[0]
  .replace(/^CREATE (?:OR REPLACE )?FUNCTION/,'CREATE FUNCTION');
const insertion="  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;\n"+
  '  PERFORM squiroo_mutation.require_manual_shopping_scope(p_household_id,p_operation_id,action_name);\n';

describe('manual shopping membership boundary source contract',()=>{
  it.each(names)('preserves the latest original %s exactly except its checked guard',name=>{
    let original=body(read(sources[name]),name);
    if(name==='delete_normalized_manual_shopping_item'){
      // 20270208 patches the previously defined linked deletion routine.
      expect(read('20270208_recipe_shopping_cart.sql')).toContain("'catalogProductId','recipeLink','cartChecked']");
      original=original.replace("'catalogProductId','recipeLink']","'catalogProductId','recipeLink','cartChecked']");
    }
    const guarded=body(sql,name);
    expect(guarded).toContain('FOR NO KEY UPDATE;\n'+insertion);
    expect(guarded.indexOf(insertion)).toBeLessThan(guarded.indexOf('SELECT * INTO prior'));
    expect(guarded.replace(insertion,'')).toBe(original);
  });
  it('keeps the public dispatcher invoker and exactly the same 41 typed routes',()=>{
    const expected=[...new Set([...source.matchAll(/'([a-z_]+)'/g)].map(m=>m[1]).filter(isNormalizedInventoryWorkflow))].sort();
    const publicBody=body(sql,'run_membership_inventory_workflow');
    expect(publicBody).toContain('SECURITY INVOKER');
    const direct=[...publicBody.matchAll(/WHEN '([a-z_]+)' THEN RETURN public\.([a-z_]+)\(/g)];
    const scoped=[...sql.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/g)];
    expect([...direct,...scoped].every(([,action,rpc])=>action===rpc)).toBe(true);
    expect(scoped.map(([,action])=>action).sort()).toEqual([...names].sort());
    expect([...direct,...scoped].map(([,action])=>action).sort()).toEqual(expected);
    expect(sql).not.toMatch(/EXECUTE\s+(?:format\(|workflow_name|p_workflow)/iu);
  });
  it('does not activate any household or expose independent marker minting',()=>{
    expect(sql).not.toMatch(/INSERT INTO squiroo_mutation\.strict_manual_shopping_homes/i);
    expect(sql).toContain('s.transaction_id=pg_current_xact_id_if_assigned()');
    expect(sql).toContain('s.actor_id=auth.uid() AND s.operation_id=op');
    expect(sql).toContain('m.membership_id=s.membership_id');
    expect(sql).toContain('s.workflow=workflow_name');
    expect(sql).toContain('PERFORM squiroo_mutation.lock_scope(hid,mid,op);\n  INSERT INTO squiroo_mutation.manual_shopping_scopes');
    expect(sql).toContain('DELETE FROM squiroo_mutation.manual_shopping_scopes');
    expect(sql).toContain('REVOKE ALL ON TABLE squiroo_mutation.strict_manual_shopping_homes,');
    expect(sql).toContain('REVOKE ALL ON FUNCTION squiroo_mutation.require_manual_shopping_scope(uuid,uuid,text)');
  });
});
