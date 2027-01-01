import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read=file=>readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
const sql=read('20270303_household_ownership_session_lock_order.sql');
const body=(s,name)=>s.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION public\\.'+name+'\\([\\s\\S]*?\\n\\$\\$;'))?.[0]
  .replace(/^CREATE (?:OR REPLACE )?FUNCTION/,'CREATE FUNCTION');

describe('ownership lifecycle lock and session contract',()=>{
  it('pins owner before household for invitation, preserving the original business body',()=>{
    const n='change_household_invitation';
    const guarded=body(sql,n);
    const insertion="  PERFORM 1 FROM public.household_members m\n"+
      "    WHERE m.household_id=p_household_id AND m.user_id=actor AND m.role='owner' FOR KEY SHARE;\n"+
      "  IF NOT FOUND OR NOT squiroo_mutation.allow_membership_session(p_household_id) THEN\n"+
      "    RAISE EXCEPTION 'Invitation change not permitted' USING ERRCODE='42501';\n  END IF;\n\n";
    expect(guarded.replace(insertion,'')).toBe(body(read('20270219_household_invitation_lifecycle.sql'),n));
    expect(guarded.indexOf(insertion)).toBeLessThan(guarded.indexOf('FOR UPDATE;'));
  });
  it('pins both memberships before household for direct ownership transfer',()=>{
    const n='transfer_household_ownership';
    const guarded=body(sql,n);
    const insertion='  PERFORM squiroo_mutation.lock_transfer_members(p_household_id,NULL,p_target_membership_id);\n';
    expect(guarded.replace(insertion,'')).toBe(body(read('20270221_household_ownership_transfer.sql'),n));
    expect(guarded.indexOf(insertion)).toBeLessThan(guarded.indexOf('FOR UPDATE;'));
    expect(sql).toContain('ORDER BY m.membership_id FOR NO KEY UPDATE');
    expect(sql).toContain('NOT actor_found OR NOT squiroo_mutation.allow_membership_session(hid)');
  });
  it('does not take the household lock before target when called via scoped facade',()=>{
    const guarded=body(sql,'membership_transfer_household_ownership');
    expect(guarded).toContain('SECURITY INVOKER');
    expect(guarded).not.toContain('lock_scope');
    expect(guarded).toContain('squiroo_mutation.run_scoped_ownership_transfer');
    const helper=sql.slice(sql.indexOf('CREATE FUNCTION squiroo_mutation.run_scoped_ownership_transfer('));
    expect(helper).toContain('IF mid IS NULL');
    expect(helper.indexOf('lock_transfer_members(hid,mid,target_mid)')).toBeLessThan(helper.indexOf('FOR SHARE;'));
    expect(helper.indexOf('FOR SHARE;')).toBeLessThan(helper.indexOf('RETURN public.transfer_household_ownership'));
  });
  it('keeps the pinning helper private, without activation or arbitrary dispatch',()=>{
    expect(sql).toContain('REVOKE ALL ON FUNCTION squiroo_mutation.lock_transfer_members(uuid,uuid,uuid)');
    expect(sql).not.toMatch(/GRANT EXECUTE ON FUNCTION squiroo_mutation\.lock_transfer_members/iu);
    expect(sql).not.toMatch(/INSERT INTO squiroo_mutation\.membership_retirements/iu);
    expect(sql).not.toMatch(/EXECUTE\s+format\(/iu);
  });
});
