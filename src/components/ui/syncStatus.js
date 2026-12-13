// Presentation-only classification of authoritative application flags.
const failureOutcomes = new Set([
  'authorization_required', 'auth_required', 'conflict', 'failed',
  'coordination_unavailable', 'storage_error', 'runtime_error', 'inactive'
]);

export function resolveSyncStatus({
  cloudEnabled = false,
  cloudReady = false,
  cloudLoading = false,
  household,
  realtimeConfirmed = true,
  online = true,
  offlineReady = false,
  cacheWarning = false,
  mutationBusy = false,
  planBusy = false,
  mealBusy = false,
  adjustmentPending = false,
  outboxStarting = false,
  outboxOutcome
} = {}) {
  const saving = mutationBusy || planBusy || mealBusy;
  const pending = saving || adjustmentPending;
  if (cacheWarning) return { kind: 'error', label: 'Speicherfehler' };
  if (!cloudEnabled) return { kind: 'local', label: 'Lokaler Modus' };
  if (offlineReady || !online) {
    return { kind: 'offline', label: pending ? 'Offline · Änderungen ausstehend' : 'Offline' };
  }
  if (saving) return { kind: 'pending', label: 'Wird gespeichert…' };
  if (failureOutcomes.has(outboxOutcome)) {
    return { kind: 'error', label: 'Synchronisierung fehlgeschlagen' };
  }
  if (adjustmentPending) return { kind: 'pending', label: 'Änderungen ausstehend' };
  if (cloudLoading || outboxStarting || !household) return { kind: 'connecting', label: 'Verbinde…' };
  if (!cloudReady || !realtimeConfirmed) return { kind: 'error', label: 'Nicht synchronisiert' };
  return { kind: 'success', label: 'Synchronisiert' };
}
