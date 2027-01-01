import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const sql=read('20270305_household_session_legacy_alias_floor.sql');
const sources={
  _apply_inventory_workflow:'20261215_zz_recipe_whole_package_cooking.sql',
  adjust_inventory_quantity:'20261212_zz_freezer_portion_locations.sql',
  _run_normalized_cooking:'20270206_linked_recipe_shopping.sql',
  _rename_pantry_location:'20270104_pantry_location_rename.sql',
  _add_restock_shopping_item:'20270125_normalized_restock_to_shopping.sql',
  complete_meal_plan:'20261212_zz_freezer_portion_locations.sql',
  apply_household_mutation:'20261212_freezer_layout_kind.sql',
  complete_outbox_meal_plan:'20261211_zzz_complete_outbox_meal_plan.sql',
  confirm_shopping_purchase:'20261211_confirm_shopping_purchase.sql',
  confirm_reviewed_shopping_purchase:'20261217_zzz_reviewed_receipt_purchase.sql',
  register_receipt_purchase:'20261214_zzzzzz_receipt_stock_package.sql',
  register_reviewed_receipt_purchase:'20261217_zzz_reviewed_receipt_purchase.sql',
  save_kitchen_layout:'20270213_kitchen_storage_objects.sql'
};
// Actual disposable migrated catalog fingerprints, exact CI run 53203145927.
// The old source files are intentionally not treated as effective bodies.
const deployedFingerprints={
  _apply_inventory_workflow:'9aeadbf5a8269018d631f8928102f057f398148a4250a16cdba71f31abc205ec',
  adjust_inventory_quantity:'d1c5c49e2b7ce1afeffbd0ba1740e21691d2ca22778bee3e94c39a3f7aa7fb6c'
};
const rows=[...sql.matchAll(/'public\.([a-z_]+)\([a-z,]+\)'::regprocedure,\s*'([a-f0-9]{64})',\s*\$anchor\$([\s\S]*?)\$anchor\$,\s*\$guard\$([\s\S]*?)\$guard\$/gu)];
const hash=text=>createHash('sha256').update(text,'utf8').digest('hex');

describe('legacy and alias exact session floor',()=>{
  it('covers exactly 13 reviewed shared and direct functions',()=>{
    expect(rows.map(([,name])=>name).sort()).toEqual(Object.keys(sources).sort());
    expect(rows).toHaveLength(13);
  });
  it.each(rows)('pins original source and checked actor membership for %s',(_row,name,fingerprint,anchor,guard)=>{
    const source=read(sources[name]);
    const start=source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION public\\.'+name+'\\('));
    const text=source.slice(start.index);
    const tag=text.match(/\bAS\s+(\$\w*\$)/iu);
    const body=text.slice(tag.index+tag[0].length,text.indexOf(tag[1],tag.index+tag[0].length));
    expect(fingerprint).toBe(deployedFingerprints[name]??hash(body));
    expect(body.split(anchor)).toHaveLength(2);
    expect(anchor).toContain('public.household_members');
    expect(anchor).toContain('FOR KEY SHARE;');
    expect(anchor).toContain("'42501'");
    expect(guard).toContain('squiroo_mutation.allow_membership_session(');
    expect(body.slice(0,body.indexOf(anchor))).not.toContain('FROM public.inventory_operations');
  });
  it('preserves actual original source plus one gate, definer/invoker mode and ACL',()=>{
    expect(sql).toContain("encode(sha256(convert_to(before_source,'UTF8')),'hex') IS DISTINCT FROM before_hash");
    expect(sql).toContain('before_definer IS DISTINCT FROM after_definer');
    expect(sql).toContain('current_acl IS DISTINCT FROM previous_acl');
    expect(sql).toContain('after_source IS DISTINCT FROM replace(before_source,needle,needle||guard)');
    expect(sql).not.toMatch(/\b(?:GRANT|REVOKE)\b/u);
    expect(sql).not.toMatch(/INSERT INTO squiroo_mutation\.membership_retirements/iu);
  });
});
