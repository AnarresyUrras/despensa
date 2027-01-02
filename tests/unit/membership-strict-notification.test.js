import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe,expect,it } from 'vitest';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const expansion=read('20270320_household_strict_notification_cutoff.sql');
const prior=read('20270225_household_membership_notification_boundary.sql');
const session=read('20270227_household_membership_session_boundary.sql');
const hash=text=>createHash('sha256').update(text,'utf8').digest('hex');
const tag=(sql,t)=>[...sql.matchAll(new RegExp('\\$'+t+'\\$([\\s\\S]*?)\\$'+t+'\\$','gu'))].map(row=>row[1]);
function body(source,name){
  const found=source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION '+name.replaceAll('.','\\.')+'\\('));
  const text=source.slice(found.index),match=text.match(/\bAS\s+(\$\w*\$)/iu);
  return text.slice(match.index+match[0].length,text.indexOf(match[1],match.index+match[0].length));
}

describe('strict personal notification transport',()=>{
  it('only restricts the three direct write commands for each personal table, preserves reads',()=>{
    for(const table of ['notification_preferences','notification_personal_state']){
      const rows=[...expansion.matchAll(new RegExp('CREATE POLICY [a-z_]+ ON public\\.'+table+' AS RESTRICTIVE FOR (INSERT|UPDATE|DELETE) TO authenticated\\n([\\s\\S]*?);','gu'))];
      expect(rows.map(([,cmd])=>cmd)).toEqual(['INSERT','UPDATE','DELETE']);
      expect(rows[0][2]).toContain('WITH CHECK (squiroo_mutation.unscoped_notification_write_ok(household_id))');
      expect(rows[1][2]).toContain('USING (squiroo_mutation.unscoped_notification_write_ok(household_id))');
      expect(rows[1][2]).toContain('WITH CHECK (squiroo_mutation.unscoped_notification_write_ok(household_id))');
      expect(rows[2][2]).toContain('USING (squiroo_mutation.unscoped_notification_write_ok(household_id))');
    }
    const predicate=body(expansion,'squiroo_mutation.unscoped_notification_write_ok');
    expect(predicate).toContain('public.is_household_member(hid)');
    expect(predicate).toContain('NOT EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes');
    expect(expansion).not.toMatch(/FOR SELECT TO authenticated|DROP POLICY|INSERT INTO squiroo_mutation\.strict_stock_homes|INSERT INTO squiroo_mutation\.stock_scopes/u);
  });
  it('keeps the original exact typed DML and live member lock rather than minting a general marker',()=>{
    const names=['membership_write_notification_preferences','membership_write_notification_state'];
    for(let i=0;i<names.length;i++){
      const n=names[i],original=body(prior,'public.'+n),declaration=tag(expansion,'decl')[i],wrapper=tag(expansion,'wrapper')[i];
      expect(original).toContain('PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL)');
      expect(original).toContain('VALUES(p_household_id,auth.uid(),');
      expect(expansion).toContain("'"+hash(original)+"'");
      expect(expansion).toContain("'"+hash(wrapper)+"'");
      expect(declaration).toContain('SECURITY DEFINER SET search_path=pg_catalog,pg_temp');
      expect(wrapper).toContain('RETURN squiroo_mutation.'+n.replace('membership_write_','write_')+'_scoped(');
      expect(declaration).not.toContain('p_user_id');
    }
    for(const gate of ['squiroo_mutation.lock_scope','public.is_household_member']){
      expect(expansion).toContain("'"+hash(body(session,gate))+"'");
    }
    expect(expansion).toContain('current_user');
    expect(expansion).toContain("Notification cutoff requires dormant scope registries");
    expect(expansion).not.toMatch(/GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)\b/u);
    expect(expansion).not.toMatch(/DELETE FROM public\.household_members|INSERT INTO squiroo_mutation\.membership_retirements/u);
  });
});
