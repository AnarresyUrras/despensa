import { publicLandingPath } from '../../constants/publicLanding.js';
import { LocalePicker } from '../../i18n/LocalePicker.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
export function AuthView({ authMode, setAuthMode, email, setEmail, password, setPassword, busy, auth, message, t: translator }) {
  const { t, locale } = useAppLocale(translator);
  const requestingRecovery = authMode === 'recoveryRequest';
  return (
    <main className="auth-wrap">
      <div className="auth card">
        <div className="brand">
          <img className="brand-wordmark" src="/brand/squiroo-logo.svg" alt="Squiroo"/>
        </div>

        <h1>{requestingRecovery ? t('auth.recoveryRequest') : authMode === 'login' ? t('auth.login') : t('auth.createAccount')}</h1>

        <p>{t(requestingRecovery ? 'auth.recoveryExplanation' : 'auth.privateAccess')}</p>
        {!requestingRecovery && <p>{t('onboarding.auth.cloud')}</p>}

        <form onSubmit={e => { e.preventDefault(); if (!busy) auth(); }}>
          <label>
            {t('auth.email')}
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>

          {!requestingRecovery && <label>
            {t('auth.password')}
            <input
              type="password"
              autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
              minLength="6"
              required
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </label>}

          <button className="primary" disabled={busy}>
            {busy
              ? t('auth.waiting')
              : requestingRecovery ? t('auth.sendRecovery') : authMode === 'login' ? t('auth.login') : t('auth.register')}
          </button>
        </form>

        <button
          className="link"
          disabled={busy}
          onClick={() => setAuthMode(authMode === 'login' ? 'signup' : 'login')}
        >
          {authMode === 'login' ? t('auth.createAccount') : requestingRecovery ? t('auth.login') : t('auth.existingAccount')}
        </button>
        {authMode === 'login' && <div>
          <button type="button" className="link" disabled={busy}
            onClick={() => setAuthMode('recoveryRequest')}>{t('auth.recoveryRequest')}</button>
        </div>}

        <LocalePicker/>
        {!requestingRecovery && <p><a className="link" href={publicLandingPath(locale)}>{t('auth.aboutSquiroo')}</a></p>}
        {message && <p className="notice" role="status">{message}</p>}
      </div>
    </main>
  );
}
