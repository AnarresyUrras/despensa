import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountProfileExport } from '../../src/features/auth/AccountProfileExport.jsx';
import { accountProfileExportEnabled, serializeAccountProfile } from '../../src/features/auth/accountProfileExport.js';

const userId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const otherId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const date='2027-01-01T22:00:00.000000Z';
const profile={schemaVersion:1,scope:'own_account_profile',generatedAt:date,
  account:{userId,email:'profile-fixture@example.invalid',emailConfirmedAt:date,createdAt:date,updatedAt:date},
  omissions:['household_data','personal_household_preferences','attachments','browser_data','provider_support_logs','credentials_and_security_secrets']};
const button=()=>screen.getByRole('button',{name:'Kontoprofil herunterladen (JSON)'});
const scope=()=>({userId,isCurrent:()=>true});
afterEach(cleanup);

describe('dormant narrow account profile',()=>{
 it('requires explicit true flag and rejects arbitrary extra fields, unexpected identities, unknown manifest',()=>{
   for (const flag of [undefined,null,'false','1',true]) expect(accountProfileExportEnabled(flag)).toBe(false);
   expect(accountProfileExportEnabled('true')).toBe(true);
   expect(serializeAccountProfile(profile,userId)).toEqual(profile);
   expect(serializeAccountProfile({...profile,household:{id:'not-mine'}},userId)).toBeNull();
   expect(serializeAccountProfile({...profile,account:{...profile.account,token:'never-export'}},userId)).toBeNull();
   expect(serializeAccountProfile({...profile,omissions:[]},userId)).toBeNull();
   expect(serializeAccountProfile({...profile,account:{...profile.account,userId:otherId}},userId)).toBeNull();
   expect(serializeAccountProfile({...profile,account:{...profile.account,createdAt:'not-a-date'}},userId)).toBeNull();
 });
 it('downloads only on explicit click, zero caller-supplied scope, no secret or household data',async()=>{
   const rpc=vi.fn().mockResolvedValue({data:profile,error:null});
   const download=vi.fn();
   render(<AccountProfileExport client={{rpc}} getSessionScope={scope} download={download}/>);
   expect(rpc).not.toHaveBeenCalled();
   expect(screen.getByText(/kein vollständiger Export/iu)).toBeTruthy();
   fireEvent.click(button());
   await waitFor(()=>expect(download).toHaveBeenCalledWith(profile));
   expect(rpc).toHaveBeenCalledWith('export_own_account_profile');
   expect(rpc).toHaveBeenCalledTimes(1);
   expect(screen.getByRole('status').textContent).toContain('Der Download wurde gestartet.');
 });
 it('fresh-login failure is localized, never raw provider error or a download',async()=>{
   const rpc=vi.fn().mockResolvedValue({data:null,error:{code:'PT401',message:'private details'}});
   const download=vi.fn();
   render(<AccountProfileExport client={{rpc}} getSessionScope={scope} download={download}/>);
   fireEvent.click(button());
   await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('Melde dich vor dem Download ab'));
   expect(screen.queryByText('private details')).toBeNull();
   expect(download).not.toHaveBeenCalled();
 });
 it('rejects a response with foreign account or additional data',async()=>{
   const rpc=vi.fn().mockResolvedValue({data:{...profile,account:{...profile.account,userId:otherId}},error:null});
   const download=vi.fn();
   render(<AccountProfileExport client={{rpc}} getSessionScope={scope} download={download}/>);
   fireEvent.click(button());
   await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('konnte nicht sicher exportiert werden'));
   expect(download).not.toHaveBeenCalled();
 });
 it('suppresses repeat click and prevents download after logout/identity change',async()=>{
   let resolve; let current=true;
   const rpc=vi.fn(()=>new Promise(done=>{resolve=done;}));
   const download=vi.fn();
   render(<AccountProfileExport client={{rpc}} getSessionScope={()=>({userId,isCurrent:()=>current})} download={download}/>);
   fireEvent.click(button());fireEvent.click(button());
   expect(rpc).toHaveBeenCalledTimes(1);
   current=false; resolve({data:profile,error:null});
   await waitFor(()=>expect(button().disabled).toBe(false));
   expect(download).not.toHaveBeenCalled();
 });
 it('cancels pending download on unmount or disabled state',async()=>{
   let resolve;
   const rpc=vi.fn(()=>new Promise(done=>{resolve=done;}));
   const download=vi.fn();
   const {rerender,unmount}=render(<AccountProfileExport client={{rpc}} getSessionScope={scope} download={download} disabled/>);
   fireEvent.click(button());
   expect(rpc).not.toHaveBeenCalled();
   rerender(<AccountProfileExport client={{rpc}} getSessionScope={scope} download={download}/>);
   fireEvent.click(button());
   unmount();
   resolve({data:profile,error:null}); await Promise.resolve(); await Promise.resolve();
   expect(download).not.toHaveBeenCalled();
 });
});
