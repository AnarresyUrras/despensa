import { defaultTranslator } from '../../i18n/index.js';

// Presentation-only classification of authoritative application flags.
const failureOutcomes = new Set([
  'authorization_required', 'auth_required', 'conflict', 'failed',
  'coordination_unavailable', 'storage_error', 'runtime_error', 'inactive',
  'storage_contract_changed', 'storage_format_mismatch'
]);

const pendingOutcomes = new Set(['pending', 'processing', 'retry_wait', 'confirmed', 'worker_busy']);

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
} = {}, t = defaultTranslator.t) {
  const saving = mutationBusy || planBusy || mealBusy;
  const pending = saving || adjustmentPending || pendingOutcomes.has(outboxOutcome);
  if (cacheWarning) return { kind: 'error', label: t('sync.status.storageError') };
  if (!cloudEnabled) return { kind: 'local', label: t('sync.status.local') };
  if (offlineReady || !online || outboxOutcome === 'offline') {
    return { kind: 'offline', label: t(pending ? 'sync.status.offlinePending' : 'sync.status.offline') };
  }
  if (saving) return { kind: 'pending', label: t('sync.status.saving') };
  if (failureOutcomes.has(outboxOutcome)) {
    return { kind: 'error', label: t('sync.status.failed') };
  }
  if (pending) return { kind: 'pending', label: t('sync.status.pending') };
  if (cloudLoading || outboxStarting || !household) return { kind: 'connecting', label: t('sync.status.connecting') };
  if (!cloudReady || !realtimeConfirmed) return { kind: 'error', label: t('sync.status.unconfirmed') };
  return { kind: 'success', label: t('sync.status.ready') };
}
