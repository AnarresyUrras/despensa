import { describe, expect, test } from 'vitest';
import { resolveSyncStatus } from '../../src/components/ui/syncStatus.js';

const ready = { cloudEnabled: true, cloudReady: true, household: { id: 'fictional' } };

describe('UX-02 synchronization status', () => {
  test.each([
    [{}, 'success', 'Synchronisiert'],
    [{ mutationBusy: true }, 'pending', 'Wird gespeichert…'],
    [{ planBusy: true }, 'pending', 'Wird gespeichert…'],
    [{ mealBusy: true }, 'pending', 'Wird gespeichert…'],
    [{ adjustmentPending: true }, 'pending', 'Änderungen ausstehend'],
    [{ outboxStarting: true }, 'connecting', 'Verbinde…'],
    [{ cloudLoading: true }, 'connecting', 'Verbinde…'],
    [{ online: false }, 'offline', 'Offline'],
    [{ offlineReady: true }, 'offline', 'Offline'],
    [{ online: false, adjustmentPending: true }, 'offline', 'Offline · Änderungen ausstehend'],
    [{ cloudReady: false }, 'error', 'Nicht synchronisiert'],
    [{ realtimeConfirmed: false }, 'error', 'Nicht synchronisiert'],
    [{ cacheWarning: true }, 'error', 'Speicherfehler'],
    [{ outboxOutcome: 'conflict', adjustmentPending: true }, 'error', 'Synchronisierung fehlgeschlagen'],
    [{ outboxOutcome: 'storage_error' }, 'error', 'Synchronisierung fehlgeschlagen'],
    [{ outboxOutcome: 'storage_contract_changed' }, 'error', 'Synchronisierung fehlgeschlagen'],
    [{ outboxOutcome: 'storage_format_mismatch' }, 'error', 'Synchronisierung fehlgeschlagen'],
    [{ outboxOutcome: 'offline', adjustmentPending: true }, 'offline', 'Offline · Änderungen ausstehend'],
    [{ outboxOutcome: 'retry_wait', adjustmentPending: true }, 'pending', 'Änderungen ausstehend'],
    [{ outboxOutcome: 'worker_busy', adjustmentPending: true }, 'pending', 'Änderungen ausstehend'],
    ...['pending', 'processing', 'retry_wait', 'confirmed', 'worker_busy'].map(outboxOutcome => [{ outboxOutcome }, 'pending', 'Änderungen ausstehend']),
    [{ outboxOutcome: 'retry_wait', online: false }, 'offline', 'Offline · Änderungen ausstehend'],
    [{ cloudEnabled: false, online: false }, 'local', 'Lokaler Modus'],
    [{ cloudEnabled: false, cacheWarning: true }, 'error', 'Speicherfehler']
  ])('classifies %j without changing write permissions', (flags, kind, label) => {
    expect(resolveSyncStatus({ ...ready, ...flags })).toEqual({ kind, label });
  });
});
