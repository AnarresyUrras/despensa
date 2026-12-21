import { LocalePicker } from '../../i18n/LocalePicker.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
export function AuthView({ authMode, setAuthMode, email, setEmail, password, setPassword, busy, auth, message, t: translator }) {
  const { t } = useAppLocale(translator);
  return (
    <div className="auth-wrap">
      <div className="auth card">
        <div className="brand">
          <img className="brand-wordmark" src="/brand/squiroo-logo.svg" alt="Squiroo"/>
        </div>

        <h1>{authMode === 'login' ? t('auth.login') : t('auth.createAccount')}</h1>

        <p>{t('auth.privateAccess')}</p>
        <p>{t('onboarding.auth.cloud')}</p>

        <form onSubmit={e => { e.preventDefault(); auth(); }}>
          <label>
            {t('auth.email')}
            <input
              type="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>

          <label>
            {t('auth.password')}
            <input
              type="password"
              minLength="6"
              required
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </label>

          <button className="primary" disabled={busy}>
            {busy
              ? t('auth.waiting')
              : authMode === 'login' ? t('auth.login') : t('auth.register')}
          </button>
        </form>

        <button
          className="link"
          onClick={() => setAuthMode(authMode === 'login' ? 'signup' : 'login')}
        >
          {authMode === 'login' ? t('auth.createAccount') : t('auth.existingAccount')}
        </button>

        <LocalePicker/>
        {message && <p className="notice">{message}</p>}
      </div>
    </div>
  );
}
