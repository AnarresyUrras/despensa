import React from 'react';
import { Snowflake } from 'lucide-react';

export function AuthView({ authMode, setAuthMode, email, setEmail, password, setPassword, busy, auth, message }) {
  return (
    <div className="auth-wrap">
      <div className="auth card">
        <div className="brand">
          <Snowflake/> Vorratsmanager
        </div>

        <h1>{authMode === 'login' ? 'Anmelden' : 'Konto erstellen'}</h1>

        <p>Privater Zugang für euren Haushalt.</p>

        <form onSubmit={e => { e.preventDefault(); auth(); }}>
          <label>
            E-Mail-Adresse
            <input
              type="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>

          <label>
            Passwort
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
              ? 'Einen Moment…'
              : authMode === 'login' ? 'Anmelden' : 'Registrieren'}
          </button>
        </form>

        <button
          className="link"
          onClick={() => setAuthMode(authMode === 'login' ? 'signup' : 'login')}
        >
          {authMode === 'login' ? 'Konto erstellen' : 'Ich habe bereits ein Konto'}
        </button>

        {message && <p className="notice">{message}</p>}
      </div>
    </div>
  );
}
