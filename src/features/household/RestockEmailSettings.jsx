import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { readRestockEmailPreference, saveRestockEmailPreference } from '../../services/restockEmailPreferences.js';

export function RestockEmailSettings({ client, householdId, disabled }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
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
    setMessage('');
    try {
      const saved = await saveRestockEmailPreference(client, householdId, enabled);
      setResult({ attempt, preference: saved });
      setMessage('Einstellung gespeichert.');
    } catch {
      // A lost response could mean the preference was saved. Read again before
      // presenting any confirmed value or allowing a second mutation.
      setResult({ attempt, error: true });
      setMessage('Speichern nicht bestätigt. Bitte neu laden.');
    } finally {
      setSaving(false);
    }
  }

  return <section className="card household-settings" aria-label="Nachkaufhinweise per E-Mail">
    <h2>Nachkaufhinweise</h2>
    <p>Erhalte Hinweise an deine bestätigte Anmelde-E-Mail. Die Einstellung gilt nur für dich in diesem Haushalt.</p>
    {current?.error ? <>
      <p role="alert">E-Mail-Einstellung nicht verfügbar.</p>
      <Button variant="secondary" disabled={disabled} onClick={() => { setMessage(''); setAttempt(value => value + 1); }}>Neu laden</Button>
    </> : !preference ? <p role="status">Einstellung wird geladen…</p> : <>
      <label className="settings-email-checkbox">
        <input type="checkbox" checked={preference.enabled} disabled={disabled || saving || (!preference.verified && !preference.enabled)}
          onChange={event => void change(event.target.checked)}/>
        <span>E-Mail-Hinweise</span>
      </label>
      {!preference.verified && <p className="muted">Bitte bestätige zuerst deine E-Mail-Adresse.</p>}
      {saving && <p role="status">Speichern…</p>}
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
