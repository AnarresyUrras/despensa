import {
  Archive, Snowflake, Tags, ShoppingCart, LayoutDashboard,
  Cloud, CloudOff, LogOut, RefreshCw, Wallet
} from 'lucide-react';

const nav = [
  ['home', 'Übersicht', LayoutDashboard],
  ['stock', 'Vorrat', Archive],
  ['freezer', 'Gefrierschrank', Snowflake],
  ['offers', 'Angebote', Tags],
  ['shopping', 'Einkaufsliste', ShoppingCart],
  ['spending', 'Ausgaben', Wallet]
];

export function AppHeader({ cloudEnabled, cloudReady, cloudLoading, household, signedIn, busy, logout }) {
  return (
    <header>
      <div className="brand">
        <span className="brand-icon">
          <Snowflake size={20}/>
        </span>

        <div>
          <b>Vorratsmanager</b>
          <small>Bestand und Sparen im Haushalt</small>
        </div>
      </div>

      <div className="header-right">
        <span className={
          cloudEnabled ? (cloudReady ? 'sync' : 'sync pending') : 'local'
        }>
          {cloudEnabled
            ? cloudReady
              ? <><Cloud size={15}/> Synchronisiert</>
              : cloudLoading || !household
                ? <><RefreshCw size={15}/> Verbinde…</>
                : <><CloudOff size={15}/> Nicht synchronisiert</>
            : <><CloudOff size={15}/> Lokaler Modus</>}
        </span>

        {signedIn && (
          <button className="icon-btn" title="Abmelden" disabled={busy} onClick={logout}>
            <LogOut size={17}/>
          </button>
        )}
      </div>
    </header>
  );
}

export function AppNavigation({ tab, disabled, onNavigate }) {
  return (
    <nav>
      {nav.map(([id, label, Icon]) => (
        <button
          key={id}
          className={tab === id ? 'active' : ''}
          disabled={disabled}
          onClick={() => onNavigate(id)}
        >
          <Icon size={17}/>
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

export function AppNotices({ message, pickerDay, cookPicker, cacheWarning, cloudEnabled, household, cloudReady, cloudLoading, busy, mutationBusy, adjustmentPending, planBusy, mealBusy, reloadCloud, retryInventoryAdjustment, offlineReady = false }) {
  return (
    <>
      {message && !pickerDay && !cookPicker && <div className="notice" role="status">{message}</div>}
      {cacheWarning && <p className="notice" role="alert">Lokale Speicherung fehlgeschlagen. Bitte Browser-Speicher prüfen.</p>}
      {offlineReady && (
        <p className="notice" role="status">
          Offline-Modus. Letzter bekannter Cloud-Bestand.
        </p>
      )}
      {cloudEnabled && household && !cloudReady && !offlineReady && (
        <div className="notice">
          <p>Cloud-Daten noch nicht bestätigt. Nur-Lese-Ansicht.</p>
          {!cloudLoading && !busy && <button type="button" className="secondary" onClick={reloadCloud}>Cloud-Daten erneut laden</button>}
        </div>
      )}
      {mutationBusy && <p className="muted" role="status">Änderungen werden gespeichert…</p>}
      {adjustmentPending && !mutationBusy && (
        <div className="notice" role="alert">
          <p>Bestandsänderung noch nicht vollständig bestätigt.</p>
          <button type="button" className="secondary" disabled={(!cloudReady && !offlineReady) || busy || planBusy || mealBusy} onClick={retryInventoryAdjustment}>Bestandsänderung erneut versuchen</button>
        </div>
      )}
    </>
  );
}

export function AppFooter({ cloudEnabled, household, resetDemo, disabled = false }) {
  return (
    <footer inert={disabled}>
      <span>
        {cloudEnabled
          ? household
            ? 'Haushalt: ' + household.name
            : 'Konto verbunden'
          : 'Änderungen werden in diesem Browser gespeichert'}
      </span>

      <div>
        {!cloudEnabled && (
          <button className="link" disabled={disabled} onClick={resetDemo}>
            Ausgangsdaten wiederherstellen
          </button>
        )}

        {household && (
          <span className="invite">
            Einladungscode: <b>{household.join_code}</b>
          </span>
        )}
      </div>
    </footer>
  );
}
