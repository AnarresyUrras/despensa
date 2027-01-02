import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe,expect,it } from 'vitest';
import { isNormalizedInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const expansion=read('20270319_household_strict_kitchen_cutoff.sql');
const shopping=read('20270318_household_strict_shopping_cutoff.sql');
const cooking=read('20270317_household_strict_cooking_cutoff.sql');
const freezer=read('20270316_household_strict_freezer_cutoff.sql');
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
const sources={manage_normalized_pantry_location:'20270105_normalized_pantry_location_lifecycle.sql'};
const wrapperSources=['rename_normalized_pantry_location','rename_pantry_location'];
const priorScope=once(once(body(stock,'squiroo_mutation.run_stock_scope'),...tag(transfer,'allowed')),...tag(transfer,'dispatch'));
const priorFacade=once(once(body(stock,'public.run_membership_inventory_workflow'),...tag(transfer,'allowed')),tag(transfer,'direct')[0],'');
const metadataScope=once(once(priorScope,...tag(metadata,'allowed')),...tag(metadata,'dispatch'));
const purchaseScope=once(once(metadataScope,...tag(purchase,'allowed')),...tag(purchase,'dispatch'));
const freezerScope=once(once(purchaseScope,...tag(freezer,'allowed')),...tag(freezer,'dispatch'));
const cookingScope=once(once(freezerScope,...tag(cooking,'allowed')),...tag(cooking,'dispatch'));
const previousScope=once(once(cookingScope,...tag(shopping,'allowed')),...tag(shopping,'dispatch'));
const metadataFacade=tag(metadata,'direct').reduce((state,line)=>once(state,line,''),once(priorFacade,...tag(metadata,'allowed')));
const purchaseFacade=tag(purchase,'direct').reduce((state,line)=>once(state,line,''),once(metadataFacade,...tag(purchase,'allowed')));
const freezerFacade=tag(freezer,'direct').reduce((state,line)=>once(state,line,''),once(purchaseFacade,...tag(freezer,'allowed')));
const cookingFacade=tag(cooking,'direct').reduce((state,line)=>once(state,line,''),once(freezerFacade,...tag(cooking,'allowed')));
const previousFacade=tag(shopping,'direct').reduce((state,line)=>once(state,line,''),once(cookingFacade,...tag(shopping,'allowed')));
const scope=once(once(previousScope,...tag(expansion,'allowed')),...tag(expansion,'dispatch'));
const facade=once(tag(expansion,'direct').reduce((state,line)=>once(state,line,''),once(previousFacade,...tag(expansion,'allowed'))),...tag(expansion,'tail'));
const allScoped=['create_normalized_manual_stock','create_existing_normalized_stock','edit_normalized_stock','delete_normalized_stock','adjust_normalized_closed_stock',
  'move_normalized_pantry_stock','move_normalized_stock_to_freezer','assign_normalized_recipe_stock','mutate_normalized_recipe','mutate_normalized_catalog_offer','register_normalized_purchase','confirm_normalized_recipe_purchase','correct_normalized_purchase_packages','void_normalized_expense','create_normalized_freezer_batch','adjust_normalized_freezer_portion','transfer_normalized_freezer_portions','edit_normalized_freezer_ingredient','clear_normalized_freezer_batch','mutate_normalized_freezer_layout','set_normalized_cooking_slot','set_normalized_dated_meal_plan','complete_normalized_dated_meal_plan','clear_normalized_meal_plan_history','complete_normalized_cooking','recook_normalized_meal','add_normalized_recipe_shortages','add_promotion_to_shopping','set_normalized_shopping_recommendations','set_normalized_shopping_suggestion_visibility','mutate_normalized_restock_shopping_item','add_normalized_restock_shopping_item',...Object.keys(sources),wrapperSources[0],'save_normalized_kitchen_layout','save_normalized_kitchen_layout_with_locations'];

describe('strict location and nested kitchen write boundary',()=>{
  it('adds fixed location route after session/household locks before receipts',()=>{
    expect(routes.map(([,name])=>name).sort()).toEqual(Object.keys(sources).sort());
    for(const [,name,before,after] of routes){
      const [,,old,phaseHash,memberAnchor]=priorRows.find(([,route])=>route===name);
      const original=body(read(sources[name]),'public.'+name);
      expect(hash(original)).toBe(old);
      const gated=once(original,memberAnchor,memberAnchor+phaseGuard);
      expect(hash(gated)).toBe(phaseHash);expect(hash(gated)).toBe(before);
      const anchor=anchors[0],guard=guards[0];
      expect(gated.indexOf(anchor)).toBeGreaterThan(gated.indexOf(phaseGuard));
      expect(gated.indexOf(anchor)).toBeLessThan(gated.indexOf('SELECT * INTO prior'));
      expect(hash(once(gated,anchor,anchor+guard))).toBe(after);
    }
  });
  it('guards V2 rename shared helper with fixed unchanged V1/V2 wrappers',()=>{
    const legacyFloor=read('20270305_household_session_legacy_alias_floor.sql');
    const helper=body(read('20270104_pantry_location_rename.sql'),'public._rename_pantry_location');
    const [,old,legacyAnchor,legacyGuard]=legacyFloor.match(/'public\._rename_pantry_location\(uuid,uuid,jsonb,integer\)'::regprocedure,\s*'([0-9a-f]{64})',\s*\$anchor\$([\s\S]*?)\$anchor\$,\s*\$guard\$([\s\S]*?)\$guard\$/u);
    expect(hash(helper)).toBe(old);
    const gated=once(helper,legacyAnchor,legacyAnchor+legacyGuard);
    const anchor=anchors[1],guard=guards[1];
    expect(gated.indexOf(anchor)).toBeGreaterThan(gated.indexOf(legacyGuard));
    expect(gated.indexOf(anchor)).toBeLessThan(gated.indexOf('SELECT * INTO prior'));
    expect(expansion).toContain("'"+hash(gated)+"'");
    expect(expansion).toContain("'"+hash(once(gated,anchor,anchor+guard))+"'");
    expect(guard).toContain('IF p_version=2 THEN');
    expect(guard).toContain('require_stock_scope(p_household_id,p_operation_id,action_name)');
    expect(allScoped).not.toContain('rename_pantry_location');
    for(const n of wrapperSources){
      const wrapper=body(read('20270104_pantry_location_rename.sql'),'public.'+n);
      expect(expansion).toContain("'"+hash(wrapper)+"'");
    }
  });
  it('retains the original nested layout validator and gives the child only the exact active parent authorization',()=>{
    const names=['save_normalized_kitchen_layout','save_normalized_kitchen_layout_with_locations'];
    const sourceFiles=['20270213_kitchen_storage_objects.sql','20270214_kitchen_auto_locations.sql'];
    const [inner,parent]=names.map((name,i)=>{
      const [,,old,phaseHash,memberAnchor]=priorRows.find(([,route])=>route===name);
      const original=body(read(sourceFiles[i]),'public.'+name);
      expect(hash(original)).toBe(old);
      const gated=once(original,memberAnchor,memberAnchor+phaseGuard);
      expect(hash(gated)).toBe(phaseHash);expect(expansion).toContain("'"+hash(gated)+"'");
      return gated;
    });
    const anchor=anchors[2],childGuard=guards[2],parentGuard=guards[3];
    expect(anchor).toContain("IF NOT FOUND THEN RAISE EXCEPTION 'Household not found'");
    expect(hash(once(inner,anchor,anchor+childGuard))).toBe('8e466aaac548607928a4c98e81b1fcfb4408315ae07aae2b14df4dcd8921bce5');
    const wrapper=tag(expansion,'wrapper')[0];
    expect(wrapper).toContain('save_kitchen_layout_inner(p_household_id,p_operation_id,p_payload,NULL)');
    expect(expansion).toContain("'"+hash(wrapper)+"'");
    expect(expansion).toContain("'"+hash(once(once(parent,anchor,anchor+parentGuard),...tag(expansion,'call')))+"'");
    expect(childGuard).toContain("require_stock_scope(p_household_id,p_parent_operation_id,'save_normalized_kitchen_layout_with_locations')");
    expect(childGuard).toContain("request->>'action'='save_normalized_kitchen_layout_with_locations' AND result IS NULL");
    expect(childGuard).toContain('p_operation_id=p_parent_operation_id');
    expect(childGuard).toContain('OR EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id)');
    expect(expansion).toContain('REVOKE ALL ON FUNCTION squiroo_mutation.save_kitchen_layout_inner(uuid,uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role');
    expect(expansion).not.toMatch(/UPDATE squiroo_mutation\.stock_scopes|INSERT INTO squiroo_mutation\.stock_scopes/u);
  });
  it('preserves every existing facade route once, immutable guards and dormant registry',()=>{
    for(const [before,after] of [[previousScope,scope],[previousFacade,facade]]){
      expect(expansion).toContain("'"+hash(before)+"'");
      expect(expansion).toContain("'"+hash(after)+"'");
    }
    const direct=[...facade.matchAll(/WHEN '([a-z_]+)' THEN RETURN public\.([a-z_]+)\(/gu)];
    const scoped=[...scope.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/gu)];
    const manualScoped=[...manual.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/gu)];
    expect(direct).toHaveLength(0);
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
