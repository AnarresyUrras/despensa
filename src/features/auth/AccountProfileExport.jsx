import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { downloadAccountProfile, requestOwnAccountProfile } from './accountProfileExport.js';

export function AccountProfileExport({ client, getSessionScope, disabled, download = downloadAccountProfile }) {
  const { t } = useAppLocale();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function submit() {
    if (disabled || pending.current || !mounted.current) return;
    const scope = getSessionScope();
    if (!scope?.userId || !scope.isCurrent()) return;
    const isCurrent = () => mounted.current && scope.isCurrent();
    pending.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await requestOwnAccountProfile(client, scope.userId, isCurrent);
      if (!isCurrent()) return;
      if (result.status === 'ready') {
        download(result.exportData);
        setFeedback('downloadStarted');
      } else if (result.status !== 'cancelled') setFeedback(result.status);
    } catch {
      if (isCurrent()) setFeedback('failed');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return <section className="card household-settings" aria-label={t('auth.profileExport.heading')}>
    <h2>{t('auth.profileExport.heading')}</h2>
    <p>{t('auth.profileExport.scope')}</p>
    <p>{t('auth.profileExport.omissions')}</p>
    <p>{t('auth.profileExport.secure')}</p>
    <Button variant="secondary" disabled={disabled || busy} pending={busy} onClick={submit}>
      {t('auth.profileExport.download')}
    </Button>
    {feedback && <p role="status">{t('auth.profileExport.'+feedback)}</p>}
    <p>{t('auth.profileExport.support')} <a href="mailto:privacy@squiroo.app">privacy@squiroo.app</a></p>
  </section>;
}
