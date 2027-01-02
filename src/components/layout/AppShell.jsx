import { useAppLocale } from '../../i18n/appLocale.js';
import { useEffect, useId, useRef, useState } from 'react';
import {
  Archive, Snowflake, BookOpen, Tags, ShoppingCart, LayoutDashboard,
  LogOut, Wallet, Menu, PanelLeftClose, PanelLeftOpen, Settings, Bell
} from 'lucide-react';
import { Button, IconButton } from '../ui/Button.jsx';
import { SyncStatus } from '../ui/SyncStatus.jsx';

const primaryDestinations = [
  ['home', 'shell.nav.home', LayoutDashboard, 'shell.nav.homeShort'],
  ['stock', 'shell.nav.stock', Archive],
  ['freezer', 'shell.nav.freezer', Snowflake, 'shell.nav.freezerShort'],
  ['recipes', 'shell.nav.recipes', BookOpen],
  ['shopping', 'shell.nav.shopping', ShoppingCart, 'shell.nav.shoppingShort']
];

const secondaryDestinations = [
  ['offers', 'shell.nav.offers', Tags],
  ['spending', 'shell.nav.spending', Wallet],
  ['settings', 'shell.nav.settings', Settings],
  ['notifications', 'notificationCenter.title', Bell]
];

export function AppHeader({ signedIn, busy, logout, t: translator, ...syncState }) {
  const { t } = useAppLocale(translator);
  return (
    <header>
      <div className="brand">
        <div>
          <img className="brand-wordmark" src="/brand/squiroo-logo.svg" alt="Squiroo"/>
          <small>{t('shell.header.tagline')}</small>
        </div>
      </div>

      <div className="header-right">
        <SyncStatus {...syncState} t={t}/>

        {signedIn && (
          <IconButton label={t('shell.header.logout')} disabled={busy} onClick={logout}>
            <LogOut size={17} aria-hidden="true"/>
          </IconButton>
        )}
      </div>
    </header>
  );
}

export function AppNavigation({ tab, disabled, onNavigate, t: translator }) {
  const { t } = useAppLocale(translator);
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

  function renderDestination([id, labelKey, Icon, shortLabelKey]) {
    const label = t(labelKey);
    return (
      <button
        type="button"
        key={id}
        className={`app-nav-destination${tab === id ? ' active' : ''}`}
        aria-label={label}
        aria-current={tab === id ? 'page' : undefined}
        title={label}
        data-short-label={shortLabelKey ? t(shortLabelKey) : label}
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
      aria-label={t('shell.nav.landmark')}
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
          label={t(collapsed ? 'shell.nav.expand' : 'shell.nav.collapse')}
          aria-expanded={!collapsed}
          disabled={disabled}
          onClick={() => setCollapsed(previous => !previous)}
        >
          {collapsed ? <PanelLeftOpen size={20} aria-hidden="true"/> : <PanelLeftClose size={20} aria-hidden="true"/>}
        </IconButton>
      </div>
      <div className="app-nav-primary">
        <p className="app-nav-group-label">{t('shell.nav.householdGroup')}</p>
        {primaryDestinations.slice(0, 4).map(renderDestination)}
        <p className="app-nav-group-label">{t('shell.nav.commerceGroup')}</p>
        {primaryDestinations.slice(4).map(renderDestination)}
        <button
          ref={moreRef}
          type="button"
          className={`app-nav-more${moreActive || showMore ? ' active' : ''}`}
          aria-label={t('shell.nav.more')}
          aria-expanded={showMore}
          aria-controls={moreId}
          data-short-label={t('shell.nav.more')}
          disabled={disabled}
          onClick={() => setMoreOpen(previous => !previous)}
        >
          <Menu size={20} aria-hidden="true"/>
          <span>{t('shell.nav.more')}</span>
        </button>
      </div>
      <div className="app-nav-secondary" id={moreId}>
        {secondaryDestinations.map(renderDestination)}
      </div>
    </nav>
  );
}

export function AppNotices({ message, pickerDay, cookPicker, cacheWarning, cloudEnabled, household, cloudReady, cloudLoading, busy, mutationBusy, adjustmentPending, planBusy, mealBusy, reloadCloud, retryInventoryAdjustment, offlineReady = false, realtimeConfirmed = true, outboxReviewAvailable = false, t: translator }) {
  const { t } = useAppLocale(translator);
  return (
    <>
      {message && !pickerDay && !cookPicker && <div className="notice" role="status">{message}</div>}
      {cacheWarning && <p className="notice" role="alert">{t('shell.notice.cacheWarning')}</p>}
      {offlineReady && (
        <p className="notice" role="status">
          {t('shell.notice.offlineReady')}
        </p>
      )}
      {cloudEnabled && household && !cloudReady && !offlineReady && cloudLoading && (
        <p className="notice" role="status">{t('shell.notice.loadingCloud')}</p>
      )}
      {cloudEnabled && household && !cloudReady && !offlineReady && !cloudLoading && (
        <div className="notice" role="alert">
          <p>{t('shell.notice.readOnly')}</p>
          {!cloudLoading && !busy && <Button variant="secondary" onClick={reloadCloud}>{t('shell.notice.reloadCloud')}</Button>}
        </div>
      )}
      {cloudEnabled && household && cloudReady && !offlineReady && !realtimeConfirmed && (
        <div className="notice" role="alert">
          <p>{t('shell.notice.realtimeUnconfirmed')}</p>
          <p>{t('shell.notice.reconnectInstructions')}</p>
        </div>
      )}
      {mutationBusy && <p className="muted" role="status">{t('shell.notice.saving')}</p>}
      {adjustmentPending && !mutationBusy && !outboxReviewAvailable && (
        <div className="notice" role="alert">
          <p>{t('shell.notice.adjustmentPending')}</p>
          <Button variant="secondary" disabled={(!cloudReady && !offlineReady) || busy || planBusy || mealBusy} onClick={retryInventoryAdjustment}>{t('shell.notice.retryAdjustment')}</Button>
        </div>
      )}
    </>
  );
}

export function AppFooter({ cloudEnabled, household, resetDemo, disabled = false, t: translator }) {
  const { t } = useAppLocale(translator);
  return (
    <footer inert={disabled}>
      <span>
        {cloudEnabled
          ? household
            ? t('shell.footer.household', { name: String(household.name) })
            : t('shell.footer.accountConnected')
          : t('shell.footer.localStorage')}
      </span>

      <div>
        {!cloudEnabled && (
          <button className="link" disabled={disabled} onClick={resetDemo}>
            {t('shell.footer.resetDemo')}
          </button>
        )}
        {' '}<a className="link" href="/third-party-notices/index.html" target="_blank" rel="noopener noreferrer">{t('shell.footer.thirdPartyNotices')}</a>

      </div>
    </footer>
  );
}
