import { useRef, useState } from 'react';
import { useAppLocale } from '../../i18n/appLocale.js';
import { Button } from '../../components/ui/Button.jsx';

export function AccountEmailSettings({ currentEmail, disabled, onRequestChange }) {
  const { t } = useAppLocale();
  const [expanded, setExpanded] = useState(false);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const pending = useRef(false);

  async function submit(event) {
    event.preventDefault();
    if (pending.current || disabled || !email.trim() || email.trim().toLowerCase() === currentEmail?.toLowerCase()) return;
    pending.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await onRequestChange(email.trim());
      setFeedback(result ? 'auth.emailChangeRequested' : 'auth.emailChangeFailed');
      if (result) {
        setEmail('');
        setExpanded(false);
      }
    } catch {
      setFeedback('auth.emailChangeFailed');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <section className="card household-settings" aria-label={t('auth.account')}>
    <h2>{t('auth.account')}</h2>
    <p>{currentEmail}</p>
    <Button variant="secondary" disabled={disabled || busy} aria-expanded={expanded}
      onClick={() => { setExpanded(value => !value); setFeedback(null); }}>{t('auth.changeEmail')}</Button>
    {expanded && <form onSubmit={submit}>
      <p>{t('auth.emailChangeExplanation')}</p>
      <label>{t('auth.newEmail')}
        <input type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} disabled={disabled || busy}/>
      </label>
      <Button type="submit" pending={busy} disabled={disabled || !email.trim() || email.trim().toLowerCase() === currentEmail?.toLowerCase()}>
        {t('auth.requestEmailChange')}
      </Button>
    </form>}
    {feedback && <p role="status">{t(feedback)}</p>}
  </section>;
}
