import React from 'react';

export function HouseholdSetup({ houseName, setHouseName, joinCode, setJoinCode, createHome, joinHome, busy, message }) {
  return (
    <div className="setup card">
      <h2>Haushalt einrichten</h2>

      <p>
        Erstelle einen Haushalt und teile den Code mit anderen Haushaltsmitgliedern,
        oder gib den Code ein, den du erhalten hast.
      </p>

      <div className="setup-grid">
        <form onSubmit={e => { e.preventDefault(); createHome(); }}>
          <h3>Haushalt erstellen</h3>

          <input
            value={houseName}
            onChange={e => setHouseName(e.target.value)}
            placeholder="Name des Haushalts"
          />

          <button className="primary" disabled={busy}>
            Haushalt erstellen
          </button>
        </form>

        <form onSubmit={e => { e.preventDefault(); joinHome(); }}>
          <h3>Haushalt beitreten</h3>

          <input
            value={joinCode}
            onChange={e => setJoinCode(e.target.value)}
            placeholder="Einladungscode"
          />

          <button className="secondary" disabled={busy}>
            Beitreten
          </button>
        </form>
      </div>

      {message && <p className="notice">{message}</p>}
    </div>
  );
}
