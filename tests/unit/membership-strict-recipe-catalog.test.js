import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe,expect,it } from 'vitest';
import { isNormalizedInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const expansion=read('20270314_household_strict_recipe_catalog_cutoff.sql');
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
const phaseGuard=tag(floor,'guard')[0],anchor=tag(expansion,'anchor')[0],guard=tag(expansion,'guard')[0];
const sources={assign_normalized_recipe_stock:'20270206_linked_recipe_shopping.sql',mutate_normalized_recipe:'20270226_household_membership_attachment_boundary.sql',mutate_normalized_catalog_offer:'20270217_catalog_package_correction.sql'};
const previousScope=once(once(body(stock,'squiroo_mutation.run_stock_scope'),...tag(transfer,'allowed')),...tag(transfer,'dispatch'));
const previousFacade=once(once(body(stock,'public.run_membership_inventory_workflow'),...tag(transfer,'allowed')),tag(transfer,'direct')[0],'');
const scope=once(once(previousScope,...tag(expansion,'allowed')),...tag(expansion,'dispatch'));
const facade=tag(expansion,'direct').reduce((state,line)=>once(state,line,''),once(previousFacade,...tag(expansion,'allowed')));
const stockRoutes=['create_normalized_manual_stock','create_existing_normalized_stock','edit_normalized_stock','delete_normalized_stock','adjust_normalized_closed_stock',
  'move_normalized_pantry_stock','move_normalized_stock_to_freezer',...Object.keys(sources)];

describe('strict recipe and catalog write boundary',()=>{
  it('only adds three fixed original routes after the session and household locks and before receipt',()=>{
    expect(routes.map(([,name])=>name).sort()).toEqual(Object.keys(sources).sort());
    for(const [,name,before,after] of routes){
      const prior=priorRows.find(([,route])=>route===name);
      const [,,old,phaseHash,memberAnchor]=prior;
      const original=body(read(sources[name]),'public.'+name);
      expect(hash(original)).toBe(old);
      let gated=once(original,memberAnchor,memberAnchor+phaseGuard);
      expect(hash(gated)).toBe(phaseHash);
      if(name==='mutate_normalized_catalog_offer'){
        for(const file of ['20270307_usual_price_retailer.sql','20270311_catalog_average_item_weight.sql','20270312_catalog_prepared_yield.sql']){
          const sql=read(file),[oldKey,validationAnchor]=tag(sql,'anchor'),[validation,newKey]=tag(sql,'replacement');
          gated=once(once(gated,oldKey,newKey),validationAnchor,file.startsWith('20270307')?validationAnchor+validation:validation+validationAnchor);
        }
        const full=read('20270313_catalog_full_product_editor.sql');
        gated=tag(full,'anchor').reduce((source,oldKey,index)=>once(source,oldKey,tag(full,'replacement')[index]),gated);
      }
      expect(hash(gated)).toBe(before);
      expect(gated.indexOf(anchor)).toBeGreaterThan(gated.indexOf(phaseGuard));
      expect(gated.indexOf(anchor)).toBeLessThan(gated.indexOf('SELECT * INTO prior'));
      expect(hash(once(gated,anchor,anchor+guard))).toBe(after);
    }
  });
  it('preserves all facade routes exactly once and only extends the same private scope',()=>{
    for(const [before,after] of [[previousScope,scope],[previousFacade,facade]]){
      expect(expansion).toContain("'"+hash(before)+"'");
      expect(expansion).toContain("'"+hash(after)+"'");
    }
    const direct=[...facade.matchAll(/WHEN '([a-z_]+)' THEN RETURN public\.([a-z_]+)\(/gu)];
    const scoped=[...scope.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/gu)];
    const manualScoped=[...manual.matchAll(/WHEN '([a-z_]+)' THEN receipt:=public\.([a-z_]+)\(/gu)];
    expect([...direct,...scoped,...manualScoped].every(([,action,rpc])=>action===rpc)).toBe(true);
    expect(scoped.map(([,action])=>action).sort()).toEqual([...stockRoutes].sort());
    const all=[...new Set([...readFileSync('./src/services/inventoryWorkflows.js','utf8').matchAll(/'([a-z_]+)'/gu)].map(row=>row[1]).filter(isNormalizedInventoryWorkflow))].sort();
    expect([...direct,...scoped,...manualScoped].map(([,action])=>action).sort()).toEqual(all);
    const check=expansion.match(/ADD CONSTRAINT stock_scopes_workflow_check CHECK \(workflow IN \(([\s\S]*?)\)\);/u)[1];
    expect(check.match(/'[a-z_]+'/gu).map(x=>x.slice(1,-1)).sort()).toEqual([...stockRoutes].sort());
    expect(scope).toContain('PERFORM squiroo_mutation.lock_scope(hid,mid,op);\n  INSERT INTO squiroo_mutation.stock_scopes');
    expect(scope).toContain('DELETE FROM squiroo_mutation.stock_scopes');
    expect(expansion).toContain('Strict-stock expansion requires dormant scope registries');
    expect(expansion).not.toMatch(/INSERT INTO squiroo_mutation\.strict_stock_homes|\bGRANT\b/u);
  });
});
