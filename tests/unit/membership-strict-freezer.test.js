import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe,expect,it } from 'vitest';
import { isNormalizedInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const expansion=read('20270316_household_strict_freezer_cutoff.sql');
const purchase=read('20270315_household_strict_purchase_cutoff.sql');
const metadata=read('20270314_household_strict_recipe_catalog_cutoff.sql');
const stock=read('20270308_household_strict_stock_cutoff.sql');
const transfer=read('20270310_household_strict_stock_transfer_cutoff.sql');
const floor=read('20270304_household_session_normalized_floor.sql');
const manual=read('20270228_household_manual_shopping_cutoff.sql');
const hash=text=>createHash('sha256').update(text,'utf8').digest('hex');
const tag=(sql,tag)=>[...sql.matchAll(new RegExp('\\$'+tag+'\\$([\\s\\S]*?)\\$'+tag+'\\$','gu'))].map(row=>row[1]);
function once(body,anchor,next){expect(body.split(anchor)).toHaveLength(2);return body.replace(anchor,()=>next);}
function body(source,name){
  const found=source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION '+name.replaceAll('.','\\.')+'\\('));const text=source.slice(found.index);
  const match=text.match(/\bAS\s+(\$\w*\$)/iu);return text.slice(match.index+match[0].length,text.indexOf(match[1],match.index+match[0].length));
}
const routes=[...expansion.matchAll(/'public\.([a-z_]+)\(uuid,uuid,jsonb\)'::regprocedure,\s*'([0-9a-f]{64})', '([0-9a-f]{64})'/gu)];
const priorRows=[...floor.matchAll(/'public\.([a-z_]+)\(uuid,uuid,jsonb\)'::regprocedure,\s*'([0-9a-f]{64})', '([0-9a-f]{64})',\s*\$anchor\$([\s\S]*?)\$anchor\$/gu)];

const phaseGuard=tag(floor,'guard')[0],anchors=tag(expansion,'anchor'),guards=tag(expansion,'guard');
const sources={create_normalized_freezer_batch:'20270226_household_membership_attachment_boundary.sql',adjust_normalized_freezer_portion:'20270116_unified_freezer_portions.sql',
  transfer_normalized_freezer_portions:'20270116_unified_freezer_portions.sql',edit_normalized_freezer_ingredient:'20270129_edit_normalized_freezer_ingredient.sql',
  clear_normalized_freezer_batch:'20270121_clear_normalized_freezer_batch.sql',mutate_normalized_freezer_layout:'20270123_normalized_freezer_layout.sql'};
const priorScope=once(once(body(stock,'squiroo_mutation.run_stock_scope'),...tag(transfer,'allowed')),...tag(transfer,'dispatch'));
const priorFacade=once(once(body(stock,'public.run_membership_inventory_workflow'),...tag(transfer,'allowed')),tag(transfer,'direct')[0],'');
const metadataScope=once(once(priorScope,...tag(metadata,'allowed')),...tag(metadata,'dispatch'));
const previousScope=once(once(metadataScope,...tag(purchase,'allowed')),...tag(purchase,'dispatch'));
const metadataFacade=tag(metadata,'direct').reduce((state,line)=>once(state,line,''),once(priorFacade,...tag(metadata,'allowed')));
const previousFacade=tag(purchase,'direct').reduce((state,line)=>once(state,line,''),once(metadataFacade,...tag(purchase,'allowed')));
const scope=once(once(previousScope,...tag(expansion,'allowed')),...tag(expansion,'dispatch'));
const facade=tag(expansion,'direct').reduce((state,line)=>once(state,line,''),once(previousFacade,...tag(expansion,'allowed')));
const allScoped=['create_normalized_manual_stock','create_existing_normalized_stock','edit_normalized_stock','delete_normalized_stock','adjust_normalized_closed_stock',
  'move_normalized_pantry_stock','move_normalized_stock_to_freezer','assign_normalized_recipe_stock','mutate_normalized_recipe','mutate_normalized_catalog_offer','register_normalized_purchase','confirm_normalized_recipe_purchase','correct_normalized_purchase_packages','void_normalized_expense',...Object.keys(sources)];

describe('strict freezer write boundary',()=>{
  it('only adds six fixed routes after session/household locks, preserves FOUND and precedes receipts',()=>{
    expect(routes.map(([,name])=>name).sort()).toEqual(Object.keys(sources).sort());
    for(const [,name,before,after] of routes){
      const [,,old,phaseHash,memberAnchor]=priorRows.find(([,route])=>route===name);
      const original=body(read(sources[name]),'public.'+name);
      expect(hash(original)).toBe(old);
      const gated=once(original,memberAnchor,memberAnchor+phaseGuard);
      expect(hash(gated)).toBe(phaseHash);expect(hash(gated)).toBe(before);
      const i=name==='mutate_normalized_freezer_layout'?1:0,anchor=anchors[i],guard=guards[0];
      expect(gated.indexOf(anchor)).toBeGreaterThan(gated.indexOf(phaseGuard));
      expect(gated.indexOf(anchor)).toBeLessThan(gated.indexOf(name==='create_normalized_freezer_batch'?'IF NOT EXISTS (SELECT 1 FROM public.inventory_operations':'SELECT * INTO prior'));
      expect(hash(once(gated,anchor,anchor+guard))).toBe(after);
    }
  });
  it('preserves every existing facade route once, immutable guards and dormant registry',()=>{
    for(const [before,after] of [[previousScope,scope],[previousFacade,facade]]){
      expect(expansion).toContain("'"+hash(before)+"'");
      expect(expansion).toContain("'"+hash(after)+"'");
    }
    const direct=[...facade.matchAll(/WHEN '([a-z_]+)' THEN RETURN public\.([a-z_]+)\(/gu)];
    const scoped=[...scope.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/gu)];
    const manualScoped=[...manual.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/gu)];
    expect([...direct,...scoped,...manualScoped].every(([,action,rpc])=>action===rpc)).toBe(true);
    expect(scoped.map(([,action])=>action).sort()).toEqual([...allScoped].sort());
    const all=[...new Set([...readFileSync('./src/services/inventoryWorkflows.js','utf8').matchAll(/'([a-z_]+)'/gu)].map(row=>row[1]).filter(isNormalizedInventoryWorkflow))].sort();
    expect([...direct,...scoped,...manualScoped].map(([,action])=>action).sort()).toEqual(all);
    const check=expansion.match(/ADD CONSTRAINT stock_scopes_workflow_check CHECK \(workflow IN \(([\s\S]*?)\)\);/u)[1];
    expect(check.match(/'[a-z_]+'/gu).map(x=>x.slice(1,-1)).sort()).toEqual([...allScoped].sort());
    expect(scope).toContain('PERFORM squiroo_mutation.lock_scope(hid,mid,op);\n  INSERT INTO squiroo_mutation.stock_scopes');
    expect(scope).toContain('DELETE FROM squiroo_mutation.stock_scopes');
    expect(expansion).toContain('Strict-stock expansion requires dormant scope registries');
    expect(expansion).not.toMatch(/INSERT INTO squiroo_mutation\.strict_stock_homes|\bGRANT\b/u);
  });
});
