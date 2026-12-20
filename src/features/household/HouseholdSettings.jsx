import { useState } from 'react';
import { Copy, Eye, EyeOff } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { RestockEmailSettings } from './RestockEmailSettings.jsx';

export function HouseholdSettings({ cloudEnabled, signedIn, household, disabled = false, client, t }) {
  const [revealed, setRevealed] = useState(false);
  const [copying, setCopying] = useState(false);
  const [feedback, setFeedback] = useState('');
  const canAccessHousehold = Boolean(cloudEnabled && signedIn && household?.id);
  const code = canAccessHousehold ? household.join_code : null;

  function toggleCode() {
    if (disabled || !code || copying) return;
    setRevealed(previous => !previous);
    setFeedback('');
  }

  async function copyCode() {
    if (disabled || !revealed || !code || copying) return;
    setCopying(true);
    setFeedback('');
    try {
      await navigator.clipboard.writeText(code);
      setFeedback('Einladungscode kopiert.');
    } catch {
      setFeedback('Kopieren nicht möglich. Bitte markiere den Code und kopiere ihn manuell.');
    } finally {
      setCopying(false);
    }
  }

  return (
    <>
      <div className="page-title">
        <div><h1>Einstellungen</h1><p>Haushalt und gemeinsame Nutzung</p></div>
      </div>
      <section className="card household-settings" aria-label="Haushaltsverwaltung">
        <h2>Haushalt</h2>
        {canAccessHousehold ? (
          <>
            <p>{household.name}</p>
            {code ? (
              <>
                <p>Teile den Einladungscode nur mit Personen, die deinem Haushalt beitreten sollen.</p>
                <div className="settings-actions">
                  <Button variant="secondary" disabled={disabled || copying} aria-expanded={revealed} onClick={toggleCode}>
                    {revealed ? <EyeOff size={18} aria-hidden="true"/> : <Eye size={18} aria-hidden="true"/>}
                    {revealed ? 'Einladungscode verbergen' : 'Einladungscode anzeigen'}
                  </Button>
                  {revealed && (
                    <Button variant="outline" disabled={disabled} pending={copying} onClick={copyCode}>
                      <Copy size={18} aria-hidden="true"/> Code kopieren
                    </Button>
                  )}
                </div>
                {revealed && (
                  <>
                    <p><code className="settings-code">{code}</code></p>
                    {feedback && <p role="status">{feedback}</p>}
                  </>
                )}
              </>
            ) : <p className="muted">Kein Einladungscode verfügbar.</p>}
          </>
        ) : (
          <p className="muted">{cloudEnabled ? 'Richte zuerst einen Haushalt ein.' : 'Lokaler Modus. Kein gemeinsamer Haushalt verbunden.'}</p>
        )}
      </section>
      {canAccessHousehold && client && <RestockEmailSettings key={household.id} client={client} householdId={household.id} disabled={disabled} t={t}/>}
    </>
  );
}
