import { useAppLocale } from '../../i18n/appLocale.js';
import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { readRestockEmailPreference, saveRestockEmailPreference } from '../../services/restockEmailPreferences.js';

export function RestockEmailSettings({ client, householdId, disabled, t: translator }) {
  const { t } = useAppLocale(translator);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const current = result?.attempt === attempt ? result : null;
  const preference = current?.preference;

  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const preference = await readRestockEmailPreference(client, householdId);
        if (active) setResult({ attempt, preference });
      } catch {
        if (active) setResult({ attempt, error: true });
      }
    }
    void read();
    return () => { active = false; };
  }, [client, householdId, attempt]);

  async function change(enabled) {
    if (!preference || disabled || saving || (enabled && !preference.verified)) return;
    setSaving(true);
    setMessage(null);
    try {
      const saved = await saveRestockEmailPreference(client, householdId, enabled);
      setResult({ attempt, preference: saved });
      setMessage('notifications.restock.saved');
    } catch {
      // A lost response could mean the preference was saved. Read again before
      // presenting any confirmed value or allowing a second mutation.
      setResult({ attempt, error: true });
      setMessage('notifications.restock.saveUnconfirmed');
    } finally {
      setSaving(false);
    }
  }

  return <section className="card household-settings" aria-label={t('notifications.restock.label')}>
    <h2>{t('notifications.restock.heading')}</h2>
    <p>{t('notifications.restock.description')}</p>
    {current?.error ? <>
      <p role="alert">{t('notifications.restock.unavailable')}</p>
      <Button variant="secondary" disabled={disabled} onClick={() => { setMessage(null); setAttempt(value => value + 1); }}>{t('notifications.restock.reload')}</Button>
    </> : !preference ? <p role="status">{t('notifications.restock.loading')}</p> : <>
      <label className="settings-email-checkbox">
        <input type="checkbox" checked={preference.enabled} disabled={disabled || saving || (!preference.verified && !preference.enabled)}
          onChange={event => void change(event.target.checked)}/>
        <span>{t('notifications.restock.optIn')}</span>
      </label>
      {!preference.verified && <p className="muted">{t('notifications.restock.verifyAddress')}</p>}
      {saving && <p role="status">{t('notifications.restock.saving')}</p>}
    </>}
    {message && <p role="status">{t(message)}</p>}
  </section>;
}
