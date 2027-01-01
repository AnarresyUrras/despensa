import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isNormalizedInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const sql=read('20270308_household_strict_stock_cutoff.sql');
const earlier=read('20270304_household_session_normalized_floor.sql');
const manual=read('20270228_household_manual_shopping_cutoff.sql');
const sources={
  create_normalized_manual_stock:'20270102_normalized_manual_stock.sql',
  create_existing_normalized_stock:'20270107_existing_normalized_stock.sql',
  edit_normalized_stock:'20270103_normalized_stock_edit.sql',
  delete_normalized_stock:'20270106_normalized_stock_deletion.sql',
  adjust_normalized_closed_stock:'20261224_storage_v2_closed_stock_adjustment.sql'
};
const rows=[...sql.matchAll(/'public\.([a-z_]+)\(uuid,uuid,jsonb\)'::regprocedure,\s*'([0-9a-f]{64})', '([0-9a-f]{64})'/gu)];
const priorRows=[...earlier.matchAll(/'public\.([a-z_]+)\(uuid,uuid,jsonb\)'::regprocedure,\s*'([0-9a-f]{64})', '([0-9a-f]{64})',\s*\$anchor\$([\s\S]*?)\$anchor\$/gu)];
const guard=sql.match(/\$guard\$([\s\S]*?)\$guard\$/u)[1];
const anchor=sql.match(/\$anchor\$([\s\S]*?)\$anchor\$/u)[1];
const phaseGuard=earlier.match(/\$guard\$([\s\S]*?)\$guard\$/u)[1];
const hash=s=>createHash('sha256').update(s,'utf8').digest('hex');
function body(source,name){
  const start=source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION public\\.'+name+'\\('));
  const text=source.slice(start.index);
  const tag=text.match(/\bAS\s+(\$\w*\$)/iu);
  return text.slice(tag.index+tag[0].length,text.indexOf(tag[1],tag.index+tag[0].length));
}

describe('strict stock scope source contract',()=>{
  it('covers exactly five independent normalized stock routes',()=>{
    expect(rows.map(([,name])=>name).sort()).toEqual(Object.keys(sources).sort());
  });
  it.each(rows)('verifies earlier exact source and inserts only a checked pre-receipt scope for %s',(_row,name,before,after)=>{
    const [, ,originalHash,phaseHash,memberAnchor]=priorRows.find(([,route])=>route===name);
    const original=body(read(sources[name]),name);
    expect(hash(original)).toBe(originalHash);
    expect(original.split(memberAnchor)).toHaveLength(2);
    const prior=original.replace(memberAnchor,memberAnchor+phaseGuard);
    expect(hash(prior)).toBe(phaseHash);
    expect(phaseHash).toBe(before);
    expect(prior.split(anchor)).toHaveLength(2);
    expect(prior.indexOf(anchor)).toBeGreaterThan(prior.indexOf(phaseGuard));
    expect(prior.indexOf(anchor)).toBeGreaterThan(prior.indexOf('FOR SHARE;'));
    expect(prior.indexOf(anchor)).toBeLessThan(prior.indexOf('SELECT * INTO prior'));
    expect(hash(prior.replace(anchor,anchor+guard))).toBe(after);
  });
  it('keeps all 41 original typed routes and both private gateways',()=>{
    const source=readFileSync(new URL('../../src/services/inventoryWorkflows.js',import.meta.url),'utf8');
    const expected=[...new Set([...source.matchAll(/'([a-z_]+)'/gu)].map(m=>m[1]).filter(isNormalizedInventoryWorkflow))].sort();
    const facade=body(sql,'run_membership_inventory_workflow');
    const previous=body(manual,'run_membership_inventory_workflow');
    const direct=[...facade.matchAll(/WHEN '([a-z_]+)' THEN RETURN public\.([a-z_]+)\(/gu)];
    const scoped=[...sql.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/gu)];
    const manualScoped=[...manual.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/gu)];
    expect([...direct,...scoped,...manualScoped].every(([,action,rpc])=>action===rpc)).toBe(true);
    expect(scoped.map(([,action])=>action).sort()).toEqual(Object.keys(sources).sort());
    expect([...direct,...scoped,...manualScoped].map(([,action])=>action).sort()).toEqual(expected);
    expect(facade).toContain('RETURN squiroo_mutation.run_manual_shopping_scope(');
    expect(facade).toContain('RETURN squiroo_mutation.run_stock_scope(');
    const branch=facade.match(/ {2}IF p_workflow IN \(\n {4}'create_normalized_manual_stock',[\s\S]*?END IF;\n/u)[0];
    expect(branch.match(/'[a-z_]+'/gu).map(x=>x.slice(1,-1)).sort()).toEqual(Object.keys(sources).sort());
    let reconstructed=previous;
    for(const n of Object.keys(sources)) reconstructed=reconstructed.replace(`    WHEN '${n}' THEN RETURN public.${n}(p_household_id,p_operation_id,p_payload);\n`,'');
    expect(facade.replace(branch,'')).toBe(reconstructed);
    expect(sql).toContain("'"+hash(previous)+"'");
    expect(sql).toContain("'"+hash(facade)+"'");
  });
  it('preserves ACL, checks exact old/new source and cannot independently mint or activate scopes',()=>{
    expect(sql).toContain('current_acl IS DISTINCT FROM previous_acl');
    expect(sql).toContain('s.transaction_id=pg_current_xact_id_if_assigned()');
    expect(sql).toContain('s.actor_id=auth.uid() AND s.operation_id=op');
    expect(sql).toContain('m.membership_id=s.membership_id');
    expect(sql).toContain('s.workflow=workflow_name');
    expect(sql).toContain('PERFORM squiroo_mutation.lock_scope(hid,mid,op);\n  INSERT INTO squiroo_mutation.stock_scopes');
    expect(sql).toContain('DELETE FROM squiroo_mutation.stock_scopes');
    expect(sql).not.toMatch(/INSERT INTO squiroo_mutation\.(?:strict_stock_homes|membership_retirements)/iu);
    expect(sql).not.toMatch(/EXECUTE\s+(?:format\(|workflow_name|p_workflow)/iu);
    expect(sql).toContain('REVOKE ALL ON TABLE squiroo_mutation.strict_stock_homes,');
    expect(sql).toContain('REVOKE ALL ON FUNCTION squiroo_mutation.require_stock_scope(uuid,uuid,text)');
  });
});
