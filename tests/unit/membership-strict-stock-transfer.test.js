import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isNormalizedInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const sql=read('20270310_household_strict_stock_transfer_cutoff.sql');
const stock=read('20270308_household_strict_stock_cutoff.sql');
const floor=read('20270304_household_session_normalized_floor.sql');
const manual=read('20270228_household_manual_shopping_cutoff.sql');
const sources={move_normalized_pantry_stock:'20270215_normalized_pantry_stock_transfer.sql',move_normalized_stock_to_freezer:'20270101_storage_v2_stock_freezer_placement.sql'};
const routes=[...sql.matchAll(/'public\.([a-z_]+)\(uuid,uuid,jsonb\)'::regprocedure,\s*'([0-9a-f]{64})', '([0-9a-f]{64})'/gu)];
const priorRows=[...floor.matchAll(/'public\.([a-z_]+)\(uuid,uuid,jsonb\)'::regprocedure,\s*'([0-9a-f]{64})', '([0-9a-f]{64})',\s*\$anchor\$([\s\S]*?)\$anchor\$/gu)];
const guard=sql.match(/\$guard\$([\s\S]*?)\$guard\$/u)[1];
const anchor=sql.match(/\$anchor\$([\s\S]*?)\$anchor\$/u)[1];
const phaseGuard=floor.match(/\$guard\$([\s\S]*?)\$guard\$/u)[1];
const hash=s=>createHash('sha256').update(s,'utf8').digest('hex');
function body(source,name){
  const start=source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION '+name.replaceAll('.','\\.')+'\\('));
  const text=source.slice(start.index);
  const tag=text.match(/\bAS\s+(\$\w*\$)/iu);
  return text.slice(tag.index+tag[0].length,text.indexOf(tag[1],tag.index+tag[0].length));
}
const allowed=[...sql.matchAll(/\$allowed\$([\s\S]*?)\$allowed\$/gu)].map(row=>row[1]);
const dispatch=[...sql.matchAll(/\$dispatch\$([\s\S]*?)\$dispatch\$/gu)].map(row=>row[1]);
const oldDirect=sql.match(/\$direct\$([\s\S]*?)\$direct\$/u)[1];
const beforeScope=body(stock,'squiroo_mutation.run_stock_scope');
const beforeFacade=body(stock,'public.run_membership_inventory_workflow');
const afterScope=beforeScope.replace(...allowed).replace(...dispatch);
const afterFacade=beforeFacade.replace(...allowed).replace(oldDirect,'');
const stockRoutes=['create_normalized_manual_stock','create_existing_normalized_stock','edit_normalized_stock','delete_normalized_stock','adjust_normalized_closed_stock',...Object.keys(sources)];

describe('strict stock transfer migration contracts',()=>{
  it('covers exactly both independent normalized stock placement routes',()=>{
    expect(routes.map(([,name])=>name).sort()).toEqual(Object.keys(sources).sort());
  });
  it.each(routes)('pins original session-gated source and only adds a pre-receipt guard for %s',(_row,name,before,after)=>{
    const prior=priorRows.find(([,route])=>route===name);
    expect(prior).toBeDefined();
    const [,,originalHash,phaseHash,memberAnchor]=prior;
    const original=body(read(sources[name]),'public.'+name);
    expect(hash(original)).toBe(originalHash);
    expect(original.split(memberAnchor)).toHaveLength(2);
    const gated=original.replace(memberAnchor,memberAnchor+phaseGuard);
    expect(hash(gated)).toBe(phaseHash);
    expect(phaseHash).toBe(before);
    expect(gated.split(anchor)).toHaveLength(2);
    expect(gated.indexOf(anchor)).toBeGreaterThan(gated.indexOf(phaseGuard));
    expect(gated.indexOf(anchor)).toBeGreaterThan(gated.indexOf('FOR SHARE;'));
    expect(gated.indexOf(anchor)).toBeLessThan(gated.indexOf('SELECT * INTO prior'));
    expect(hash(gated.replace(anchor,anchor+guard))).toBe(after);
  });
  it('preserves every existing typed workflow and redirects only the two transfer routes into the existing scope',()=>{
    expect(beforeScope.split(allowed[0])).toHaveLength(2);
    expect(beforeScope.split(dispatch[0])).toHaveLength(2);
    expect(beforeFacade.split(allowed[0])).toHaveLength(2);
    expect(beforeFacade.split(oldDirect)).toHaveLength(2);
    for (const [before,after] of [[beforeScope,afterScope],[beforeFacade,afterFacade]]){
      expect(sql).toContain("'"+hash(before)+"'");
      expect(sql).toContain("'"+hash(after)+"'");
    }
    const source=readFileSync('./src/services/inventoryWorkflows.js','utf8');
    const expected=[...new Set([...source.matchAll(/'([a-z_]+)'/gu)].map(m=>m[1]).filter(isNormalizedInventoryWorkflow))].sort();
    const direct=[...afterFacade.matchAll(/WHEN '([a-z_]+)' THEN RETURN public\.([a-z_]+)\(/gu)];
    const scoped=[...afterScope.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/gu)];
    const manualScoped=[...manual.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/gu)];
    expect([...direct,...scoped,...manualScoped].every(([,action,rpc])=>action===rpc)).toBe(true);
    expect(scoped.map(([,action])=>action).sort()).toEqual(stockRoutes.sort());
    expect([...direct,...scoped,...manualScoped].map(([,action])=>action).sort()).toEqual(expected);
    const helperBranch=afterScope.match(/workflow_name NOT IN \(\n[\s\S]*?\) OR jsonb_typeof/u)[0];
    const facadeBranch=afterFacade.match(/ {2}IF p_workflow IN \(\n {4}'create_normalized_manual_stock',[\s\S]*?END IF;\n/u)[0];
    for(const branch of [helperBranch,facadeBranch]) expect(branch.match(/'[a-z_]+'/gu).map(x=>x.slice(1,-1)).sort()).toEqual(stockRoutes);
    const check=sql.match(/ADD CONSTRAINT stock_scopes_workflow_check CHECK \(workflow IN \(([\s\S]*?)\)\);/u)[1];
    expect(check.match(/'[a-z_]+'/gu).map(x=>x.slice(1,-1)).sort()).toEqual(stockRoutes);
    expect(afterScope).toContain('PERFORM squiroo_mutation.lock_scope(hid,mid,op);\n  INSERT INTO squiroo_mutation.stock_scopes');
    expect(afterScope).toContain('DELETE FROM squiroo_mutation.stock_scopes\n    WHERE household_id=hid AND transaction_id=pg_current_xact_id()');
    expect(afterFacade).toContain('RETURN squiroo_mutation.run_manual_shopping_scope(');
  });
  it('retains the existing private scope, refuses activation/drift, and changes no privileges',()=>{
    const priorGuard=body(stock,'squiroo_mutation.require_stock_scope');
    expect(sql).toContain("'"+hash(priorGuard)+"'");
    expect(sql).toContain('LOCK TABLE squiroo_mutation.strict_stock_homes,squiroo_mutation.stock_scopes IN ACCESS EXCLUSIVE MODE;');
    expect(sql).toContain('IF EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes)');
    expect(sql).toContain('OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN');
    expect(sql).toContain('current_acl IS DISTINCT FROM previous_acl');
    expect(sql).toContain('current_owner IS DISTINCT FROM previous_owner');
    expect(sql).toContain('current_config IS DISTINCT FROM previous_config');
    expect(sql).not.toMatch(/CREATE (?:OR REPLACE )?(?:TABLE|FUNCTION)|GRANT EXECUTE|INSERT INTO squiroo_mutation\./iu);
    expect(sql).not.toMatch(/EXECUTE\s+(?:format\(|workflow_name|p_workflow)/iu);
  });
});
