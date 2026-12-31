import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { readHouseholdMembership, transferHouseholdOwnership } from '../../services/householdMembership.js';

export function HouseholdOwnershipSettings({ client, householdId, disabled, t, onOwnershipChanged }) {
  const [opened, setOpened] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [pending, setPending] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const locked = useRef(false);
  const current = result?.attempt === attempt ? result : null;
  const membership = current?.membership;
  const owner = membership?.members.some(member => member.self && member.role === 'owner');
  const blocked = disabled || pending;

  useEffect(() => {
    if (!opened) return;
    let active = true;
    async function read() {
      try {
        const value = await readHouseholdMembership(client, householdId);
        if (active) setResult({ attempt, membership: value });
      } catch {
        if (active) setResult({ attempt, error: true });
      }
    }
    void read();
    return () => { active = false; };
  }, [client, householdId, opened, attempt]);

  function reload() {
    if (blocked || locked.current) return;
    setConfirmation(null);
    setFeedback(null);
    setAttempt(value => value + 1);
  }

  async function confirmTransfer() {
    if (blocked || locked.current || !owner || !confirmation) return;
    locked.current = true;
    setPending(true);
    setFeedback(null);
    setConfirmation(null);
    try {
      const updated = await transferHouseholdOwnership(client, householdId, membership.revision, confirmation);
      setResult({ attempt, membership: updated });
      setFeedback('household.settings.transferSaved');
    } catch {
      // The response can be lost after a commit. Never claim failure or allow
      // another transfer from the obsolete snapshot; require a fresh read.
      setResult({ attempt, error: true });
      setFeedback('household.settings.transferUnconfirmed');
    } finally {
      // A committed but unconfirmed change must also hide obsolete owner UI.
      onOwnershipChanged?.();
      locked.current = false;
      setPending(false);
    }
  }

  return <section className="card household-settings" aria-label={t('household.settings.membersHeading')}>
    <h2>{t('household.settings.membersHeading')}</h2>
    <Button variant="secondary" disabled={blocked} aria-expanded={opened} onClick={() => {
      if (opened) { setConfirmation(null); setFeedback(null); }
      else reload();
      setOpened(value => !value);
    }}>{t(opened ? 'household.settings.membersHide' : 'household.settings.membersShow')}</Button>
    {opened && <>
      {!current ? <p role="status">{t('household.settings.membersLoading')}</p> : current.error ? <>
        <p role="alert">{t(feedback || 'household.settings.membersUnavailable')}</p>
        <Button variant="secondary" disabled={blocked} onClick={reload}>{t('household.settings.membersReload')}</Button>
      </> : <>
        <p>{t('household.settings.membersExplain')}</p>
        <ul className="household-member-list">
          {membership.members.map(member => <li key={member.id}>
            <p>{t(member.role === 'owner' ? 'household.settings.memberOwner' : 'household.settings.memberRole')}
              {member.self ? ' · ' + t('household.settings.memberSelf') : ''}</p>
            <p><code style={{ overflowWrap: 'anywhere' }}>{member.id}</code></p>
            {owner && !member.self && member.role === 'member' && !confirmation && <Button
              variant="outline" disabled={blocked} onClick={() => {
                setConfirmation(member.id);
                setFeedback(null);
              }}>{t('household.settings.transferStart')}</Button>}
          </li>)}
        </ul>
        {confirmation && <div role="group" aria-label={t('household.settings.transferHeading')}>
          <p>{t('household.settings.transferWarning')}</p>
          <p><code style={{ overflowWrap: 'anywhere' }}>{confirmation}</code></p>
          <div className="settings-actions">
            <Button disabled={blocked} onClick={confirmTransfer}>{t('household.settings.transferConfirm')}</Button>
            <Button variant="secondary" disabled={blocked} onClick={() => setConfirmation(null)}>{t('household.settings.inviteCancel')}</Button>
          </div>
        </div>}
        <Button variant="secondary" disabled={blocked || Boolean(confirmation)} onClick={reload}>{t('household.settings.membersReload')}</Button>
        {feedback && <p role="status">{t(feedback)}</p>}
      </>}
    </>}
  </section>;
}
