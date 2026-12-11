import React from 'react';
import { describe, expect, test, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { AuthView } from '../../src/features/auth/AuthView.jsx';
import { HouseholdSetup } from '../../src/features/household/HouseholdSetup.jsx';

import {
  AppHeader,
  AppNavigation,
  AppNotices,
  AppFooter
} from '../../src/components/layout/AppShell.jsx';

import {
  SearchBox,
  InventoryViewSwitch
} from '../../src/components/ui/ViewControls.jsx';

describe('ARCH-08: Application shell', () => {
  test('delegates authentication and retains controlled credentials', () => {
    const auth = vi.fn();
    const setAuthMode = vi.fn();
    const setEmail = vi.fn();
    const setPassword = vi.fn();

    render(
      <AuthView
        authMode="login"
        setAuthMode={setAuthMode}
        email="fictional@example.test"
        setEmail={setEmail}
        password="fictional-password"
        setPassword={setPassword}
        busy={false}
        auth={auth}
        message="Fictional authentication message"
      />
    );

    expect(screen.getByLabelText('E-Mail-Adresse').value)
      .toBe('fictional@example.test');

    fireEvent.change(
      screen.getByLabelText('E-Mail-Adresse'),
      { target: { value: 'another@example.test' } }
    );

    expect(setEmail).toHaveBeenCalledWith(
      'another@example.test'
    );

    fireEvent.change(
      screen.getByLabelText('Passwort'),
      { target: { value: 'another-password' } }
    );

    expect(setPassword).toHaveBeenCalledWith(
      'another-password'
    );

    fireEvent.submit(
      screen.getByRole('button', { name: 'Anmelden' }).closest('form')
    );

    expect(auth).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole('button', { name: 'Konto erstellen' })
    );

    expect(setAuthMode).toHaveBeenCalledWith('signup');

    expect(screen.getByText('Fictional authentication message'))
      .toBeTruthy();
  });

  test('delegates household creation and joining without owning draft state', () => {
    const createHome = vi.fn();
    const joinHome = vi.fn();
    const setHouseName = vi.fn();
    const setJoinCode = vi.fn();

    render(
      <HouseholdSetup
        houseName="Fictional household"
        setHouseName={setHouseName}
        joinCode="TEST-CODE"
        setJoinCode={setJoinCode}
        createHome={createHome}
        joinHome={joinHome}
        busy={false}
        message=""
      />
    );

    fireEvent.change(
      screen.getByPlaceholderText('Name des Haushalts'),
      { target: { value: 'Another household' } }
    );

    expect(setHouseName).toHaveBeenCalledWith('Another household');

    fireEvent.change(
      screen.getByPlaceholderText('Einladungscode'),
      { target: { value: 'OTHER-CODE' } }
    );

    expect(setJoinCode).toHaveBeenCalledWith('OTHER-CODE');

    fireEvent.click(
      screen.getByRole('button', { name: 'Haushalt erstellen' })
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Beitreten' })
    );

    expect(createHome).toHaveBeenCalledTimes(1);
    expect(joinHome).toHaveBeenCalledTimes(1);
  });

  test('preserves local and cloud status presentation and footer actions', () => {
    const logout = vi.fn();
    const resetDemo = vi.fn();

    const household = {
      id: 'fictional-household',
      name: 'Fictional household',
      join_code: 'TEST-CODE'
    };

    const { rerender } = render(
      <>
        <AppHeader
          cloudEnabled={false}
          signedIn={false}
        />
        <AppFooter
          cloudEnabled={false}
          resetDemo={resetDemo}
        />
      </>
    );

    expect(screen.getByText('Lokaler Modus')).toBeTruthy();

    expect(screen.queryByTitle('Abmelden')).toBeNull();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Ausgangsdaten wiederherstellen'
      })
    );

    expect(resetDemo).toHaveBeenCalledTimes(1);

    rerender(
      <>
        <AppHeader
          cloudEnabled
          cloudReady
          household={household}
          signedIn
          busy={false}
          logout={logout}
        />
        <AppFooter
          cloudEnabled
          household={household}
          resetDemo={resetDemo}
        />
      </>
    );

    expect(screen.getByText('Synchronisiert')).toBeTruthy();
    expect(screen.getByText('Haushalt: Fictional household')).toBeTruthy();
    expect(screen.getByText('TEST-CODE')).toBeTruthy();

    fireEvent.click(screen.getByTitle('Abmelden'));

    expect(logout).toHaveBeenCalledTimes(1);

    expect(screen.queryByText('Ausgangsdaten wiederherstellen'))
      .toBeNull();
  });

  test('preserves active navigation and disables navigation during blocked operations', () => {
    const onNavigate = vi.fn();

    const { rerender } = render(
      <AppNavigation
        tab="home"
        disabled={false}
        onNavigate={onNavigate}
      />
    );

    expect(screen.getByRole('button', { name: 'Übersicht' }).className)
      .toBe('active');

    fireEvent.click(
      screen.getByRole('button', { name: 'Vorrat' })
    );

    expect(onNavigate).toHaveBeenCalledWith('stock');

    rerender(
      <AppNavigation
        tab="stock"
        disabled
        onNavigate={onNavigate}
      />
    );

    const buttons = screen.getAllByRole('button');

    expect(buttons).toHaveLength(6);
    expect(buttons.every(button => button.disabled)).toBe(true);

    fireEvent.click(
      screen.getByRole('button', { name: 'Angebote' })
    );

    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  test('preserves cloud reload, cache warnings and pending adjustment controls', () => {
    const reloadCloud = vi.fn();
    const retryInventoryAdjustment = vi.fn();

    const props = {
      message: 'Fictional notice',
      cacheWarning: true,
      cloudEnabled: true,
      household: { id: 'fictional-household' },
      cloudReady: false,
      cloudLoading: false,
      busy: false,
      mutationBusy: false,
      adjustmentPending: true,
      planBusy: false,
      mealBusy: false,
      reloadCloud,
      retryInventoryAdjustment
    };

    const { rerender } = render(
      <AppNotices {...props} />
    );

    expect(screen.getByText('Fictional notice')).toBeTruthy();

    expect(screen.getByText(
      'Lokale Speicherung fehlgeschlagen. Bitte Browser-Speicher prüfen.'
    )).toBeTruthy();

    expect(screen.getByText(
      'Cloud-Daten noch nicht bestätigt. Nur-Lese-Ansicht.'
    )).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Cloud-Daten erneut laden'
      })
    );

    expect(reloadCloud).toHaveBeenCalledTimes(1);

    const retry = () => screen.getByRole('button', {
      name: 'Bestandsänderung erneut versuchen'
    });

    expect(retry().disabled).toBe(true);

    rerender(
      <AppNotices
        {...props}
        cloudReady
        pickerDay="2027-01-01"
      />
    );

    expect(screen.queryByText('Fictional notice')).toBeNull();

    expect(retry().disabled).toBe(false);

    fireEvent.click(retry());

    expect(retryInventoryAdjustment).toHaveBeenCalledTimes(1);
  });

  test('delegates search and preserves configurable view switch resets', () => {
    const setSearch = vi.fn();
    const setView = vi.fn();

    const { rerender } = render(
      <>
        <SearchBox
          placeholder="Search fictional products"
          search="rice"
          setSearch={setSearch}
        />

        <InventoryViewSwitch
          view="stock"
          setView={setView}
          logCount={3}
          setSearch={setSearch}
        />
      </>
    );

    fireEvent.change(
      screen.getByPlaceholderText('Search fictional products'),
      { target: { value: 'pasta' } }
    );

    expect(setSearch).toHaveBeenCalledWith('pasta');

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Bewegungen (3)'
      })
    );

    expect(setView).toHaveBeenCalledWith('log');
    expect(setSearch).toHaveBeenCalledWith('');

    setSearch.mockClear();

    rerender(
      <InventoryViewSwitch
        view="log"
        setView={setView}
        logCount={3}
        resetSearch={false}
        setSearch={setSearch}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Bestand' })
    );

    expect(setView).toHaveBeenLastCalledWith('stock');
    expect(setSearch).not.toHaveBeenCalled();
  });
});
