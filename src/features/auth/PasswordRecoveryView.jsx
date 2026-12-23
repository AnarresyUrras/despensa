import { useState } from 'react';
import { useAppLocale } from '../../i18n/appLocale.js';
import { LocalePicker } from '../../i18n/LocalePicker.jsx';

export function PasswordRecoveryView({ checking, busy, onComplete, onCancel, message }) {
  const { t } = useAppLocale();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  return <main className="auth-wrap">
    <div className="auth card">
      <div className="brand">
        <img className="brand-wordmark" src="/brand/squiroo-logo.svg" alt="Squiroo"/>
      </div>
      <h1>{t('auth.recoveryUpdate')}</h1>
      {checking ? <p role="status">{t('auth.waiting')}</p> : <>
        <form onSubmit={event => {
          event.preventDefault();
          if (!busy && password.length >= 6 && password === confirmation) onComplete(password);
        }}>
          <label>{t('auth.newPassword')}
            <input type="password" autoComplete="new-password" required minLength={6} value={password}
              onChange={event => setPassword(event.target.value)} disabled={busy}/>
          </label>
          <label>{t('auth.confirmPassword')}
            <input type="password" autoComplete="new-password" required minLength={6} value={confirmation}
              onChange={event => setConfirmation(event.target.value)} disabled={busy}/>
          </label>
          {confirmation && password !== confirmation && <p role="status">{t('auth.passwordMismatch')}</p>}
          <button type="submit" className="primary" disabled={busy || password.length < 6 || password !== confirmation}>
            {t('auth.savePassword')}
          </button>
        </form>
        <button type="button" className="link" disabled={busy} onClick={onCancel}>{t('auth.abortRecovery')}</button>
      </>}
      <LocalePicker/>
      {message && <p className="notice" role="status">{message}</p>}
    </div>
  </main>;
}
