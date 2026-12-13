import { act, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { AppHeader } from '../../src/components/layout/AppShell.jsx';

const ready = { cloudEnabled: true, cloudReady: true, household: { id: 'fictional' }, signedIn: true, logout: () => {} };

describe('UX-02 header synchronization status', () => {
  test('updates pending, failure and confirmed states without disabling logout by itself', () => {
    const { rerender } = render(<AppHeader {...ready}/>);
    expect(screen.getByText('Synchronisiert')).toBeTruthy();
    rerender(<AppHeader {...ready} adjustmentPending/>);
    expect(screen.getByText('Änderungen ausstehend')).toBeTruthy();
    expect(screen.queryByText('Synchronisiert')).toBeNull();
    rerender(<AppHeader {...ready} adjustmentPending outboxOutcome="conflict"/>);
    expect(screen.getByText('Synchronisierung fehlgeschlagen')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Abmelden' }).disabled).toBe(false);
    rerender(<AppHeader {...ready}/>);
    expect(screen.getByText('Synchronisiert')).toBeTruthy();
  });

  test('responds to browser connectivity changes', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const { unmount } = render(<AppHeader {...ready}/>);
    try {
      act(() => {
        online.mockReturnValue(false);
        window.dispatchEvent(new Event('offline'));
      });
      expect(screen.getByText('Offline')).toBeTruthy();
      expect(screen.queryByText('Synchronisiert')).toBeNull();
      act(() => {
        online.mockReturnValue(true);
        window.dispatchEvent(new Event('online'));
      });
      expect(screen.getByText('Synchronisiert')).toBeTruthy();
      expect(screen.getByText('Synchronisiert').closest('[aria-live]').getAttribute('aria-live')).toBe('polite');
    } finally {
      unmount();
      online.mockRestore();
    }
  });

  test('does not report a verified snapshot after a realtime interruption', () => {
    const { rerender } = render(<AppHeader {...ready} realtimeConfirmed={false}/>);
    expect(screen.getByText('Nicht synchronisiert')).toBeTruthy();
    rerender(<AppHeader {...ready} realtimeConfirmed/>);
    expect(screen.getByText('Synchronisiert')).toBeTruthy();
  });
});
