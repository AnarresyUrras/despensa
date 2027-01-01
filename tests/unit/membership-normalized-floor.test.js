import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const inventory=readFileSync(new URL('../../docs/HOUSEHOLD_NORMALIZED_WRITE_CUTOFF_INVENTORY.md',import.meta.url),'utf8').split('## Aliases')[0];
const migration=read('20270304_household_session_normalized_floor.sql');
const guard=migration.match(/\$guard\$([\s\S]*?)\$guard\$/u)[1];
const rows=[...migration.matchAll(/'public\.([a-z_]+)\(uuid,uuid,jsonb\)'::regprocedure,\s*'([0-9a-f]{64})', '([0-9a-f]{64})',\s*\$anchor\$([\s\S]*?)\$anchor\$/gu)];
const manual=new Set(['add_normalized_manual_shopping_item','edit_normalized_manual_shopping_item','set_normalized_manual_shopping_checked',
  'delete_normalized_manual_shopping_item','clear_normalized_completed_shopping_items']);
const sources=Object.fromEntries([...inventory.matchAll(/\[`([a-z_]+)`\]\(\.\.\/supabase\/migrations\/([^#]+)#L\d+\)/gu)].map(([,name,file])=>[name,file]));
const hash=text=>createHash('sha256').update(text,'utf8').digest('hex');
const patches={
  add_normalized_recipe_shortages:["data=jsonb_set(data,'{qty}',entry->'qty')","data=jsonb_set(CASE WHEN data->'qty' IS DISTINCT FROM entry->'qty' THEN data-'cartChecked' ELSE data END,'{qty}',entry->'qty')"],
  confirm_normalized_recipe_purchase:["data=jsonb_set(data,'{qty}',to_jsonb(remaining))","data=jsonb_set(data-'cartChecked','{qty}',to_jsonb(remaining))"]
};

describe('normalized session floor exact body inventory',()=>{
  it('covers exactly the remaining 32 direct functions and not aliases or already guarded manual paths',()=>{
    expect(rows.map(([,name])=>name).sort()).toEqual(Object.keys(sources).filter(n=>!manual.has(n)).sort());
    expect(rows).toHaveLength(32);
  });
  it.each(rows)('verifies exact reviewed source hash for %s',(_row,name,before,after,anchor)=>{
    const source=read(sources[name]);
    const start=source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION public\\.'+name+'\\('));
    const text=source.slice(start.index);
    const tag=text.match(/\bAS\s+(\$\w*\$)/iu);
    let original=text.slice(tag.index+tag[0].length,text.indexOf(tag[1],tag.index+tag[0].length));
    if(patches[name]){
      const [old,next]=patches[name];
      expect(read('20270208_recipe_shopping_cart.sql')).toContain(next);
      expect(original.split(old)).toHaveLength(2);
      original=original.replace(old,next);
    }
    expect(hash(original)).toBe(before);
    expect(original.split(anchor)).toHaveLength(2);
    expect(anchor).toContain('public.household_members');
    expect(anchor).toContain('FOR KEY SHARE;');
    expect(anchor).toContain("'42501'");
    expect(original.indexOf(anchor)).toBeLessThan(original.indexOf('FOR NO KEY UPDATE'));
    expect(hash(original.replace(anchor,anchor+guard))).toBe(after);
  });
  it('fails closed on source drift and preserves the ACL and fixed signature',()=>{
    expect(migration).toContain("encode(sha256(convert_to(before_source,'UTF8')),'hex') IS DISTINCT FROM before_hash");
    expect(migration).toContain('current_acl IS DISTINCT FROM previous_acl');
    expect(migration).toContain("encode(sha256(convert_to(after_source,'UTF8')),'hex') IS DISTINCT FROM after_hash");
    expect(migration).not.toMatch(/\b(?:GRANT|REVOKE)\b/u);
    expect(migration).not.toMatch(/INSERT INTO squiroo_mutation\.membership_retirements/iu);
  });
});
