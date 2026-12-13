import { useEffect, useId, useRef, useState } from 'react';
import {
  Archive, Snowflake, Tags, ShoppingCart, LayoutDashboard,
  LogOut, Wallet, Menu, PanelLeftClose, PanelLeftOpen, Settings
} from 'lucide-react';
import { Button, IconButton } from '../ui/Button.jsx';
import { SyncStatus } from '../ui/SyncStatus.jsx';

const primaryDestinations = [
  ['home', 'Übersicht', LayoutDashboard, 'Home'],
  ['stock', 'Vorrat', Archive, 'Vorrat'],
  ['freezer', 'Gefrierschrank', Snowflake, 'TK'],
  ['shopping', 'Einkaufsliste', ShoppingCart, 'Einkauf']
];

const secondaryDestinations = [
  ['offers', 'Angebote', Tags],
  ['spending', 'Ausgaben', Wallet],
  ['settings', 'Einstellungen', Settings]
];

export function AppHeader({ signedIn, busy, logout, ...syncState }) {
  return (
    <header>
      <div className="brand">
        <span className="brand-icon">
          <Snowflake size={20} aria-hidden="true"/>
        </span>

        <div>
          <b>despensa.</b>
          <small>Bestand und Sparen im Haushalt</small>
        </div>
      </div>

      <div className="header-right">
        <SyncStatus {...syncState}/>

        {signedIn && (
          <IconButton label="Abmelden" disabled={busy} onClick={logout}>
            <LogOut size={17} aria-hidden="true"/>
          </IconButton>
        )}
      </div>
    </header>
  );
}

export function AppNavigation({ tab, disabled, onNavigate }) {
  const [collapsed, setCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreId = useId();
  const navigationRef = useRef(null);
  const moreRef = useRef(null);
  const showMore = moreOpen && !disabled;
  const moreActive = secondaryDestinations.some(([id]) => id === tab);

  useEffect(() => {
    if (disabled) setMoreOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!showMore) return undefined;
    function closeOutside(event) {
      if (!navigationRef.current?.contains(event.target)) setMoreOpen(false);
    }
    function closeOnResize() {
      setMoreOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    const mobileQuery = window.matchMedia?.('(width < 768px)');
    mobileQuery?.addEventListener?.('change', closeOnResize);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      mobileQuery?.removeEventListener?.('change', closeOnResize);
    };
  }, [showMore]);

  function selectDestination(id) {
    if (disabled) return;
    if (showMore && secondaryDestinations.some(([destination]) => destination === id)) {
      moreRef.current?.focus();
    }
    setMoreOpen(false);
    onNavigate(id);
  }

  function renderDestination([id, label, Icon, shortLabel]) {
    return (
      <button
        type="button"
        key={id}
        className={`app-nav-destination${tab === id ? ' active' : ''}`}
        aria-label={label}
        aria-current={tab === id ? 'page' : undefined}
        title={label}
        data-short-label={shortLabel || label}
        disabled={disabled}
        onClick={() => selectDestination(id)}
      >
        <Icon size={20} aria-hidden="true"/>
        <span>{label}</span>
      </button>
    );
  }

  return (
    <nav
      ref={navigationRef}
      className="app-navigation"
      aria-label="Hauptnavigation"
      data-collapsed={collapsed}
      data-more-open={showMore}
      onKeyDown={event => {
        if (event.key === 'Escape' && showMore) {
          event.preventDefault();
          setMoreOpen(false);
          moreRef.current?.focus();
        }
      }}
      onBlur={event => {
        if (showMore && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setMoreOpen(false);
        }
      }}
    >
      <div className="app-nav-top">
        <IconButton
          className="app-nav-collapse"
          label={collapsed ? 'Navigation ausklappen' : 'Navigation einklappen'}
          aria-expanded={!collapsed}
          disabled={disabled}
          onClick={() => setCollapsed(previous => !previous)}
        >
          {collapsed ? <PanelLeftOpen size={20} aria-hidden="true"/> : <PanelLeftClose size={20} aria-hidden="true"/>}
        </IconButton>
      </div>
      <div className="app-nav-primary">
        <p className="app-nav-group-label">Haushalt</p>
        {primaryDestinations.slice(0, 3).map(renderDestination)}
        <p className="app-nav-group-label">Einkauf &amp; Finanzen</p>
        {primaryDestinations.slice(3).map(renderDestination)}
        <button
          ref={moreRef}
          type="button"
          className={`app-nav-more${moreActive || showMore ? ' active' : ''}`}
          aria-label="Mehr"
          aria-expanded={showMore}
          aria-controls={moreId}
          data-short-label="Mehr"
          disabled={disabled}
          onClick={() => setMoreOpen(previous => !previous)}
        >
          <Menu size={20} aria-hidden="true"/>
          <span>Mehr</span>
        </button>
      </div>
      <div className="app-nav-secondary" id={moreId}>
        {secondaryDestinations.map(renderDestination)}
      </div>
    </nav>
  );
}

export function AppNotices({ message, pickerDay, cookPicker, cacheWarning, cloudEnabled, household, cloudReady, cloudLoading, busy, mutationBusy, adjustmentPending, planBusy, mealBusy, reloadCloud, retryInventoryAdjustment, offlineReady = false, realtimeConfirmed = true }) {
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
          {!cloudLoading && !busy && <Button variant="secondary" onClick={reloadCloud}>Cloud-Daten erneut laden</Button>}
        </div>
      )}
      {cloudEnabled && household && cloudReady && !offlineReady && !realtimeConfirmed && (
        <div className="notice" role="alert">
          <p>Cloud-Bestand nach Verbindungsunterbrechung noch nicht erneut bestätigt.</p>
          <p>Prüfe ausstehende Vorgänge und beende offene Eingaben. Melde dich anschließend ab und erneut an, um den Cloud-Bestand neu zu laden.</p>
        </div>
      )}
      {mutationBusy && <p className="muted" role="status">Änderungen werden gespeichert…</p>}
      {adjustmentPending && !mutationBusy && (
        <div className="notice" role="alert">
          <p>Bestandsänderung noch nicht vollständig bestätigt.</p>
          <Button variant="secondary" disabled={(!cloudReady && !offlineReady) || busy || planBusy || mealBusy} onClick={retryInventoryAdjustment}>Bestandsänderung erneut versuchen</Button>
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

      </div>
    </footer>
  );
}
