import { existsSync, readFileSync } from 'node:fs';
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
const retailerPath=new URL('../../supabase/migrations/20270307_usual_price_retailer.sql',import.meta.url);
const reviewedRetailerValidation=`
      -- An older client can omit the new metadata when recording a quote.
      -- Retain the source only when the usual price has not changed.
      IF NOT next_offer ? 'usualRetailer' AND old_offer ? 'usualRetailer'
        AND next_offer->'usualCents' IS NOT DISTINCT FROM old_offer->'usualCents' THEN
        next_offer := next_offer || jsonb_build_object('usualRetailer',old_offer->'usualRetailer');
      END IF;
      IF next_offer ? 'usualRetailer' AND next_offer->'usualRetailer'<>'null'::jsonb THEN
        IF jsonb_typeof(next_offer->'usualRetailer') IS DISTINCT FROM 'string'
          OR btrim(next_offer->>'usualRetailer')=''
          OR btrim(next_offer->>'usualRetailer')<>next_offer->>'usualRetailer'
          OR length(next_offer->>'usualRetailer')>120
          OR next_offer->>'usualRetailer' ~ '[[:cntrl:]]'
          OR lower(next_offer->>'usualRetailer')='andere'
          OR NOT (
            next_offer->>'usualRetailer' IN ('Rewe','Kaufland','Lidl','Norma','Aldi')
            OR (old_offer->'usualRetailer' IS NOT DISTINCT FROM next_offer->'usualRetailer')
            OR EXISTS (SELECT 1 FROM public.household_items r
              WHERE r.household_id=p_household_id AND r.kind='retailer'
                AND r.data->>'name'=next_offer->>'usualRetailer')
          ) THEN
          RAISE EXCEPTION 'Invalid usual price retailer' USING ERRCODE='22023';
        END IF;
      END IF;
`;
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
  it('accepts only six exact catalog bodies and proves retailer, weight, yield, complete editor and spoon patches commute',()=>{
    const row=rows.find(([,name])=>name==='mutate_normalized_catalog_offer');
    const [,name,baseHash,floorHash,anchor]=row;
    const source=read(sources[name]).split('CREATE OR REPLACE FUNCTION public.'+name+'(')[1];
    const tag=source.match(/\bAS\s+(\$\w*\$)/iu);
    const base=source.slice(tag.index+tag[0].length,source.indexOf(tag[1],tag.index+tag[0].length));
    const key="next_offer-ARRAY['usualCents','targetCents','observations']<>'{}'::jsonb";
    const nextKey="next_offer-ARRAY['usualCents','targetCents','observations','usualRetailer']<>'{}'::jsonb";
    const retailerAnchor="PERFORM public._inventory_number(next_offer->'targetCents',max_safe,true);";
    // The feature may be deployed before #322. Retain the reviewed fixture
    // even on branches not yet containing #363; check actual replacement
    // constants against it whenever merging that migration into this tree.
    if(existsSync(retailerPath)){
      const retained=readFileSync(retailerPath,'utf8');
      expect(retained).toContain('$anchor$'+key+'$anchor$');
      expect(retained).toContain('$replacement$'+nextKey+'$replacement$');
      expect(retained).toContain('$anchor$'+retailerAnchor+'$anchor$');
      expect(retained).toContain('$replacement$'+reviewedRetailerValidation+'$replacement$');
    }
    const addRetailer=body=>{
      expect(body.split(key)).toHaveLength(2);
      expect(body.split(retailerAnchor)).toHaveLength(2);
      return body.replace(key,nextKey).replace(retailerAnchor,()=>retailerAnchor+reviewedRetailerValidation);
    };
    const addFloor=body=>{
      expect(body.split(anchor)).toHaveLength(2);
      return body.replace(anchor,()=>anchor+guard);
    };
    expect(hash(base)).toBe(baseHash);
    expect(hash(addFloor(base))).toBe(floorHash);
    const retailerBefore=hash(addRetailer(base));
    const bothAfter=hash(addFloor(addRetailer(base)));
    expect(addRetailer(addFloor(base))).toBe(addFloor(addRetailer(base)));
    expect(retailerBefore).toBe('44136b89ea386f6e345025f4bedf438c62b755ca724f4497ed0660ca0ed32b8d');
    expect(bothAfter).toBe('293e685eb1bc50e84c3f6d8886eefcf2058e5c3186579fd6f4c298cadac738a2');
    expect(migration).toContain("IF target='public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)'::regprocedure THEN");
    expect(migration).toContain("before_hash:='"+retailerBefore+"';");
    expect(migration).toContain("after_hash:='"+bothAfter+"';");
    const weight=read('20270311_catalog_average_item_weight.sql');
    const [oldKeys,locationAnchor]=[...weight.matchAll(/\$anchor\$([\s\S]*?)\$anchor\$/gu)].map(row=>row[1]);
    const [weightValidation,newKeys]=[...weight.matchAll(/\$replacement\$([\s\S]*?)\$replacement\$/gu)].map(row=>row[1]);
    const addWeight=body=>{
      expect(body.split(oldKeys)).toHaveLength(2);
      expect(body.split(locationAnchor)).toHaveLength(2);
      return body.replace(oldKeys,newKeys).replace(locationAnchor,()=>weightValidation+locationAnchor);
    };
    const weightBefore=hash(addWeight(addRetailer(base)));
    const weightAfter=hash(addFloor(addWeight(addRetailer(base))));
    expect(addFloor(addWeight(addRetailer(base)))).toBe(addWeight(addRetailer(addFloor(base))));
    expect(weightBefore).toBe('411f698b98ab24682b16336ab574f52e65078506cfc1631c62788826f0c0cc1a');
    expect(weightAfter).toBe('04c9b33ec6ef0e85466c711933dcfa2ffd3174ef3c10afb4af9d2e9a1ecd8897');
    expect(migration).toContain("before_hash:='"+weightBefore+"';");
    expect(migration).toContain("after_hash:='"+weightAfter+"';");
    expect(weight).toContain("WHEN '"+retailerBefore+"' THEN");
    expect(weight).toContain("expected_after:='"+weightBefore+"';");
    expect(weight).toContain("WHEN '"+bothAfter+"' THEN");
    expect(weight).toContain("expected_after:='"+weightAfter+"';");
    const yieldMigration=read('20270312_catalog_prepared_yield.sql');
    const [yieldOldKeys,yieldLocation]=[...yieldMigration.matchAll(/\$anchor\$([\s\S]*?)\$anchor\$/gu)].map(row=>row[1]);
    const [yieldValidation,yieldNewKeys]=[...yieldMigration.matchAll(/\$replacement\$([\s\S]*?)\$replacement\$/gu)].map(row=>row[1]);
    const addYield=body=>{
      expect(body.split(yieldOldKeys)).toHaveLength(2);
      expect(body.split(yieldLocation)).toHaveLength(2);
      return body.replace(yieldOldKeys,yieldNewKeys).replace(yieldLocation,()=>yieldValidation+yieldLocation);
    };
    const fullMigration=read('20270313_catalog_full_product_editor.sql');
    const fullAnchors=[...fullMigration.matchAll(/\$anchor\$([\s\S]*?)\$anchor\$/gu)].map(row=>row[1]);
    const fullReplacements=[...fullMigration.matchAll(/\$replacement\$([\s\S]*?)\$replacement\$/gu)].map(row=>row[1]);
    expect(fullAnchors).toHaveLength(fullReplacements.length);
    const addFull=body=>fullAnchors.reduce((source,anchor,index)=>{
      expect(source.split(anchor)).toHaveLength(2);
      return source.replace(anchor,()=>fullReplacements[index]);
    },body);
    const yieldBody=addYield(addWeight(addRetailer(base)));
    const fullBody=addFull(yieldBody);
    const yieldBefore=hash(yieldBody),yieldAfter=hash(addFloor(yieldBody));
    const fullBefore=hash(fullBody),fullAfter=hash(addFloor(fullBody));
    expect(yieldBefore).toBe('e0606ece3feba7ef83d363c69666b69de381b122d19f0f4f99a292460b6049d5');
    expect(yieldAfter).toBe('c42406526f5077ccb2c605ffea08c782d3220d39d5bee3369f213d9a06942600');
    expect(fullBefore).toBe('8663f3c7d2a5485ebcb522be4d96089ee1849cd8e765007d9f7d83e8ce889677');
    expect(fullAfter).toBe('5153c3b55177a2159015f1e578ae89c0fd5eb7424b6f1dcdb4f449fa73eb9e94');
    expect(addFull(addYield(addWeight(addRetailer(addFloor(base)))))).toBe(addFloor(fullBody));
    expect(addFull(addFloor(yieldBody))).toBe(addFloor(fullBody));
    const spoonMigration=read('20270323_catalog_recipe_spoon_grams.sql');
    const [spoonKeys,spoonLocation]=[...spoonMigration.matchAll(/\$anchor\$([\s\S]*?)\$anchor\$/gu)].map(row=>row[1]);
    const [spoonValidation,spoonNewKeys]=[...spoonMigration.matchAll(/\$replacement\$([\s\S]*?)\$replacement\$/gu)].map(row=>row[1]);
    const addSpoon=body=>{
      expect(body.split(spoonKeys)).toHaveLength(2);
      expect(body.split(spoonLocation)).toHaveLength(2);
      return body.replace(spoonKeys,spoonNewKeys).replace(spoonLocation,()=>spoonValidation+spoonLocation);
    };
    const spoonBody=addSpoon(fullBody);
    const spoonBefore=hash(spoonBody),spoonAfter=hash(addFloor(spoonBody));
    expect(spoonBefore).toBe('3ec933f42e659ac5ff8ba55f22f08551ffe6741af803330624a9c0c65258d8be');
    expect(spoonAfter).toBe('440aad5ee0e188f72057e5bd3d0d1d8be0dd3bcbe13413c2d0feed9dd7a4ee03');
    expect(addSpoon(addFloor(fullBody))).toBe(addFloor(spoonBody));
    const strictMigration=read('20270314_household_strict_recipe_catalog_cutoff.sql');
    const strictAnchor=strictMigration.match(/needle constant text := \$anchor\$([\s\S]*?)\$anchor\$/u)[1];
    const strictGuard=strictMigration.match(/guard constant text := \$guard\$([\s\S]*?)\$guard\$/u)[1];
    const addStrict=body=>{
      expect(body.split(strictAnchor)).toHaveLength(2);
      return body.replace(strictAnchor,()=>strictAnchor+strictGuard);
    };
    const strictBody=addStrict(addFloor(fullBody));
    const strictBefore=hash(strictBody),strictAfter=hash(addSpoon(strictBody));
    expect(strictBefore).toBe('8d9737a96451580f6b0f7bbc1bf944fff2e101ce5bf9529376e51b00dc40452c');
    expect(strictAfter).toBe('d2503fc3f4729c12f6fdf7820ba66c35c55ce15654c6dc188312083876d68a3d');
    expect(addStrict(addFloor(spoonBody))).toBe(addSpoon(strictBody));
    expect(strictMigration).toContain("before_hash:='"+spoonAfter+"';");
    expect(strictMigration).toContain("after_hash:='"+strictAfter+"';");
    expect(spoonMigration).toContain("WHEN '"+fullBefore+"' THEN");
    expect(spoonMigration).toContain("expected_after:='"+spoonBefore+"';");
    expect(spoonMigration).toContain("WHEN '"+strictBefore+"' THEN");
    expect(spoonMigration).toContain("expected_after:='"+strictAfter+"';");
    expect([...spoonMigration.matchAll(/WHEN '([0-9a-f]{64})' THEN/gu)].map(row=>row[1])).toEqual([fullBefore,strictBefore]);
    const compatibilityBranch=migration.split("IF target='public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)'::regprocedure THEN")[1]
      .split('IF NOT is_definer')[0];
    expect([...compatibilityBranch.matchAll(/before_hash:='([0-9a-f]{64})'/gu)].map(row=>row[1])).toEqual([retailerBefore,weightBefore,yieldBefore,fullBefore,spoonBefore]);
    expect([...compatibilityBranch.matchAll(/after_hash:='([0-9a-f]{64})'/gu)].map(row=>row[1])).toEqual([bothAfter,weightAfter,yieldAfter,fullAfter,spoonAfter]);
    expect(migration).toContain("has_function_privilege('authenticated',target,'EXECUTE')");
    expect(migration).toContain("has_function_privilege('anon',target,'EXECUTE')");
    expect(migration).toContain("has_function_privilege('service_role',target,'EXECUTE')");
  });
  it('fails closed on source drift and preserves the ACL and fixed signature',()=>{
    expect(migration).toContain("encode(sha256(convert_to(before_source,'UTF8')),'hex') IS DISTINCT FROM before_hash");
    expect(migration).toContain('current_acl IS DISTINCT FROM previous_acl');
    expect(migration).toContain("encode(sha256(convert_to(after_source,'UTF8')),'hex') IS DISTINCT FROM after_hash");
    expect(migration).not.toMatch(/\b(?:GRANT|REVOKE)\b/u);
    expect(migration).not.toMatch(/INSERT INTO squiroo_mutation\.membership_retirements/iu);
  });
});
