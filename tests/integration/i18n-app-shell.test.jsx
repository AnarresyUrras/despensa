import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { AppFooter, AppHeader, AppNavigation, AppNotices } from '../../src/components/layout/AppShell.jsx';
import { createI18n, i18n } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';
import { renderApp } from '../helpers.jsx';

const resources = {
  de,
  es: {
    shell: {
      'nav.landmark': 'Navegación principal',
      'nav.home': 'Resumen',
      'nav.homeShort': 'Inicio',
      'nav.more': 'Más',
      'nav.spending': 'Gastos',
      'header.logout': 'Cerrar sesión',
      'footer.household': 'Hogar: {name}',
      'notice.readOnly': 'Datos de la nube sin confirmar. Solo lectura.'
    },
    sync: { 'status.ready': 'Sincronizado' }
  }
};
const spanish = () => createI18n(resources, { strict: true }).forLocale('es-ES').t;
const ready = { cloudEnabled: true, cloudReady: true, household: { id: 'fictional' } };

describe('I18N-02 application shell', () => {
  test('localizes accessible and mobile navigation labels without translating destination IDs', () => {
    const navigate = vi.fn();
    render(<AppNavigation tab="home" t={spanish()} onNavigate={navigate} />);
    const nav = within(screen.getByRole('navigation', { name: 'Navegación principal' }));
    const home = nav.getByRole('button', { name: 'Resumen' });
    expect(home.getAttribute('title')).toBe('Resumen');
    expect(home.getAttribute('aria-current')).toBe('page');
    expect(home.dataset.shortLabel).toBe('Inicio');
    expect(nav.getByRole('button', { name: 'Gefrierschrank' }).dataset.shortLabel).toBe('TK');
    const more = nav.getByRole('button', { name: 'Más' });
    expect(more.dataset.shortLabel).toBe('Más');
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(nav.getByRole('button', { name: 'Gastos' }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith('spending');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);
  });

  test('localizes header and sync text independently while preserving the sync state', () => {
    const logout = vi.fn();
    const t = spanish();
    const { rerender } = render(<AppHeader {...ready} t={t} signedIn logout={logout} />);
    expect(screen.getByText('Bestand und Sparen im Haushalt')).toBeTruthy();
    expect(screen.getByText('Sincronizado').closest('[data-sync-state]').dataset.syncState).toBe('success');
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(logout).toHaveBeenCalledTimes(1);
    rerender(<AppHeader {...ready} t={t} signedIn logout={logout} busy cacheWarning />);
    expect(screen.getByText('Speicherfehler').closest('[data-sync-state]').dataset.syncState).toBe('error');
    expect(screen.getByRole('button', { name: 'Cerrar sesión' }).disabled).toBe(true);
  });

  test('translates shell-owned notices and footer while preserving literal user text', () => {
    const name = '<b>Casa {name}</b>';
    const household = { id: 'fictional', name };
    const t = spanish();
    const reloadCloud = vi.fn();
    const message = 'Unchanged message from another feature';
    render(<>
      <AppNotices cloudEnabled household={household} cloudReady={false} t={t}
        reloadCloud={reloadCloud} message={message} />
      <AppFooter cloudEnabled household={household} t={t} />
    </>);
    expect(screen.getByText('Datos de la nube sin confirmar. Solo lectura.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(message);
    const footer = screen.getByText('Hogar: ' + name);
    expect(footer.querySelector('b')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cloud-Daten erneut laden' }));
    expect(reloadCloud).toHaveBeenCalledTimes(1);
  });

  test('keeps German as the only shipped shell locale and confirms demo reset in German', () => {
    renderApp({}, 'Übersicht');
    expect(i18n.locales).toEqual(['de']);
    expect(screen.getByRole('navigation', { name: 'Hauptnavigation' })).toBeTruthy();
    const confirmReset = vi.fn(() => false);
    vi.stubGlobal('confirm', confirmReset);
    fireEvent.click(screen.getByRole('button', { name: 'Ausgangsdaten wiederherstellen' }));
    expect(confirmReset).toHaveBeenCalledExactlyOnceWith(
      'Ausgangsdaten wiederherstellen? Lokale Änderungen gehen verloren.'
    );
  });
});
