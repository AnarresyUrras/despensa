import { useAppLocale } from '../../i18n/appLocale.js';
export function HouseholdSetup({ houseName, setHouseName, joinCode, setJoinCode, createHome, joinHome, busy, message, t: translator }) {
  const { t } = useAppLocale(translator);
  return (
    <div className="setup card">
      <h2>{t('household.setup.heading')}</h2>

      <p>
        {t('household.setup.description')}
      </p>

      <div className="setup-grid">
        <form onSubmit={e => { e.preventDefault(); createHome(); }}>
          <h3>{t('household.setup.create')}</h3>
          <p>{t('onboarding.setup.create')}</p>

          <input
            value={houseName}
            onChange={e => setHouseName(e.target.value)}
            placeholder={t('household.setup.name')} aria-label={t('household.setup.name')}
          />

          <button className="primary" disabled={busy}>
            {t('household.setup.create')}
          </button>
        </form>

        <form onSubmit={e => { e.preventDefault(); joinHome(); }}>
          <h3>{t('household.setup.join')}</h3>
          <p>{t('onboarding.setup.join')}</p>

          <input
            value={joinCode}
            onChange={e => setJoinCode(e.target.value)}
            placeholder={t('household.setup.invite')} aria-label={t('household.setup.invite')}
          />

          <button className="secondary" disabled={busy}>
            {t('household.setup.joinButton')}
          </button>
        </form>
      </div>

      {message && <p className="notice" role="alert">{message}</p>}
    </div>
  );
}
