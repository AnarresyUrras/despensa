import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe,expect,it } from 'vitest';

const read=file=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');
describe('historical Auth prototype isolation',()=>{
  it('uses the exact original invoker writers only for the historical floor, never for the actual boundary',()=>{
    const setup=read('supabase/tests/household_membership_session_prototype_setup.sql');
    const original=read('supabase/migrations/20270225_household_membership_notification_boundary.sql');
    const fixture=read('scripts/membership-session-prototype.mjs');
    for(const name of ['preferences','state']){
      const body=original.split('CREATE FUNCTION public.membership_write_notification_'+name+'(')[1].split('AS $$')[1].split('$$;')[0];
      expect(setup).toContain("'"+createHash('sha256').update(body).digest('hex')+"'");
      expect(setup).toContain('CREATE FUNCTION public.test_session_write_notification_'+name+'(');
      expect(fixture).toContain("c.rpc(boundary?'membership_write_notification_"+name+"':'test_session_write_notification_"+name+"'");
    }
    expect(setup).toContain('RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER');
    expect(setup).toContain('Isolated empty database required');
    expect(setup).not.toContain('CREATE OR REPLACE FUNCTION public.membership_write_notification');
    expect(fixture).toContain("denied(await writePrefs(old,home,current,6)");
    expect(fixture).toContain("denied(await writeState(old,home,current)");
    expect(fixture).toContain("denied(await old.from('notification_preferences').upsert");
  });
  it('drops both test-only API functions and checks their absence before actual-floor proof',()=>{
    const runner=read('scripts/v2-ephemeral-ci.mjs');
    for(const name of ['preferences','state']){
      expect(runner).toContain('drop function if exists public.test_session_write_notification_'+name+'(');
      expect(runner).toContain("to_regprocedure('public.test_session_write_notification_"+name+"(");
    }
    expect(runner.indexOf('drop function if exists public.test_session_write_notification_preferences')).toBeLessThan(runner.indexOf('await testMembershipSessions({ target,sql,admin,runId,boundary:true })'));
  });
});
