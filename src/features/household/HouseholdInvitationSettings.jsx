import { useEffect, useRef, useState } from 'react';
import { Copy, Eye, EyeOff } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { readHouseholdInvitation, changeHouseholdInvitation } from '../../services/householdInvitations.js';

export function HouseholdInvitationSettings({ client, householdId, disabled, t }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [revealed, setRevealed] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const locked = useRef(false);
  const resultCurrent = result?.attempt === attempt ? result : null;
  const invitation = resultCurrent?.invitation;
  const code = invitation?.code;
  const blocked = disabled || pending;

  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const value = await readHouseholdInvitation(client, householdId);
        if (active) setResult({ attempt, invitation: value });
      } catch {
        if (active) setResult({ attempt, error: true });
      }
    }
    void read();
    return () => { active = false; };
  }, [client, householdId, attempt]);

  function reload() {
    if (blocked || locked.current) return;
    setRevealed(false);
    setConfirmation(null);
    setFeedback(null);
    setAttempt(value => value + 1);
  }

  async function copyCode() {
    if (blocked || locked.current || !revealed || !code) return;
    locked.current = true;
    setPending(true);
    setFeedback(null);
    try {
      await navigator.clipboard.writeText(code);
      setFeedback('household.settings.copied');
    } catch {
      setFeedback('household.settings.copyFailed');
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  async function confirmChange() {
    if (blocked || locked.current || invitation?.role !== 'owner' || !confirmation) return;
    locked.current = true;
    setPending(true);
    setRevealed(false);
    setFeedback(null);
    setConfirmation(null);
    try {
      const saved = await changeHouseholdInvitation(client, householdId, invitation.revision, confirmation === 'rotate');
      setResult({ attempt, invitation: saved });
      setFeedback('household.settings.inviteSaved');
    } catch {
      // A transport failure may have committed; never repeat without a
      // confirmed fresh snapshot or display the previous invitation as valid.
      setResult({ attempt, error: true });
      setFeedback('household.settings.inviteUnconfirmed');
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  if (!resultCurrent) return <p role="status">{t('household.settings.inviteLoading')}</p>;
  if (resultCurrent.error) return <>
    <p role="alert">{t(feedback || 'household.settings.inviteUnavailable')}</p>
    <Button variant="secondary" disabled={blocked} onClick={reload}>{t('household.settings.inviteReload')}</Button>
  </>;

  return <>
    <p>{t(invitation.role === 'owner' ? 'household.settings.roleOwner' : 'household.settings.roleMember')}</p>
    {code ? <>
      <p>{t('household.settings.share')}</p>
      <div className="settings-actions">
        <Button variant="secondary" disabled={blocked || Boolean(confirmation)} aria-expanded={revealed} onClick={() => {
          setRevealed(value => !value);
          setFeedback(null);
        }}>
          {revealed ? <EyeOff size={18} aria-hidden="true"/> : <Eye size={18} aria-hidden="true"/>}
          {revealed ? t('household.settings.hide') : t('household.settings.show')}
        </Button>
        {revealed && <Button variant="outline" pending={pending} disabled={disabled || Boolean(confirmation)} onClick={copyCode}>
          <Copy size={18} aria-hidden="true"/> {t('household.settings.copy')}
        </Button>}
      </div>
      {revealed && <p><code className="settings-code" style={{ overflowWrap: 'anywhere' }}>{code}</code></p>}
    </> : <p className="muted">{t('household.settings.inviteDisabled')}</p>}
    {invitation.role === 'owner' && <>
      {confirmation ? <div role="group" aria-label={t('household.settings.inviteConfirm')}>
        <p>{t(confirmation === 'rotate' ? 'household.settings.rotateWarning' : 'household.settings.revokeWarning')}</p>
        <div className="settings-actions">
          <Button disabled={blocked} onClick={confirmChange}>{t('household.settings.inviteConfirm')}</Button>
          <Button variant="secondary" disabled={blocked} onClick={() => setConfirmation(null)}>{t('household.settings.inviteCancel')}</Button>
        </div>
      </div> : <div className="settings-actions">
        <Button variant="outline" disabled={blocked} onClick={() => { setConfirmation('rotate'); setRevealed(false); setFeedback(null); }}>
          {t(code ? 'household.settings.inviteRotate' : 'household.settings.inviteCreate')}
        </Button>
        {code && <Button variant="outline" disabled={blocked} onClick={() => { setConfirmation('revoke'); setRevealed(false); setFeedback(null); }}>
          {t('household.settings.inviteRevoke')}
        </Button>}
      </div>}
    </>}
    <Button variant="secondary" disabled={blocked || Boolean(confirmation)} onClick={reload}>{t('household.settings.inviteReload')}</Button>
    {feedback && <p role="status">{t(feedback)}</p>}
  </>;
}
