import { LocalePicker } from '../../i18n/LocalePicker.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { useState } from 'react';
import { Copy, Eye, EyeOff } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { RestockEmailSettings } from './RestockEmailSettings.jsx';
import { HouseholdHelp } from './HouseholdHelp.jsx';

export function HouseholdSettings({ cloudEnabled, signedIn, household, disabled = false, client, t: translator }) {
  const { t } = useAppLocale(translator);
  const [revealed, setRevealed] = useState(false);
  const [copying, setCopying] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const canAccessHousehold = Boolean(cloudEnabled && signedIn && household?.id);
  const code = canAccessHousehold ? household.join_code : null;

  function toggleCode() {
    if (disabled || !code || copying) return;
    setRevealed(previous => !previous);
    setFeedback(null);
  }

  async function copyCode() {
    if (disabled || !revealed || !code || copying) return;
    setCopying(true);
    setFeedback(null);
    try {
      await navigator.clipboard.writeText(code);
      setFeedback('household.settings.copied');
    } catch {
      setFeedback('household.settings.copyFailed');
    } finally {
      setCopying(false);
    }
  }

  return (
    <>
      <div className="page-title">
        <div><h1>{t('household.settings.heading')}</h1><p>{t('household.settings.description')}</p></div>
      </div>
      <section className="card household-settings" aria-label={t('household.settings.region')}>
        <h2>{t('household.settings.household')}</h2>
        {canAccessHousehold ? (
          <>
            <p>{household.name}</p>
            {code ? (
              <>
                <p>{t('household.settings.share')}</p>
                <div className="settings-actions">
                  <Button variant="secondary" disabled={disabled || copying} aria-expanded={revealed} onClick={toggleCode}>
                    {revealed ? <EyeOff size={18} aria-hidden="true"/> : <Eye size={18} aria-hidden="true"/>}
                    {revealed ? t('household.settings.hide') : t('household.settings.show')}
                  </Button>
                  {revealed && (
                    <Button variant="outline" disabled={disabled} pending={copying} onClick={copyCode}>
                      <Copy size={18} aria-hidden="true"/> {t('household.settings.copy')}
                    </Button>
                  )}
                </div>
                {revealed && (
                  <>
                    <p><code className="settings-code">{code}</code></p>
                    {feedback && <p role="status">{t(feedback)}</p>}
                  </>
                )}
              </>
            ) : <p className="muted">{t('household.settings.noCode')}</p>}
          </>
        ) : (
          <p className="muted">{cloudEnabled ? t('household.settings.needsHousehold') : t('household.settings.local')}</p>
        )}
      </section>
      <LocalePicker/>
      <HouseholdHelp t={t}/>
      {canAccessHousehold && client && <RestockEmailSettings key={household.id} client={client} householdId={household.id} disabled={disabled} t={t}/>}
    </>
  );
}
