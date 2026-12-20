import { isNormalizedStockEdit, observeNormalizedStock } from '../../domain/normalizedStockEdit.js';
import {
  attachFilesToDraft
} from '../../services/outbox/durableAttachments.js';

import {
  createInventoryAdjustment
} from '../../services/inventoryOperations.js';

import {
  createInventoryWorkflow,
  isNormalizedInventoryWorkflow
} from '../../services/inventoryWorkflows.js';

import {
  createOutboxScope
} from '../../services/outbox/operationContract.js';

import {
  openOutboxRepository
} from '../../services/outbox/outboxRepository.js';

import {
  createOutboxRuntime
} from '../../services/outbox/outboxRuntime.js';

import {
  nextOutboxWake,
  recordRetryCycle
} from '../../services/outbox/retryScheduling.js';

import {
  saveOfflineSnapshot
} from '../../services/outbox/offlineSnapshot.js';

import {
  projectPendingRows
} from '../../services/outbox/pendingProjection.js';

import {
  fromRows
} from '../../domain/householdData.js';

import {
  publishOutboxChange
} from '../../services/outbox/outboxNotifications.js';

import {
  unfinishedOperations,
  manualRetryEvent
} from '../../services/outbox/outboxReview.js';

import {
  outboxWorkerLockName
} from '../../services/outbox/outboxWorker.js';

let repositoryPromise;

function getRepository() {
  if (!repositoryPromise) {
    repositoryPromise = openOutboxRepository()
      .catch(error => {
        repositoryPromise = undefined;
        throw error;
      });
  }

  return repositoryPromise;
}

// Opening IndexedDB is asynchronous, but operation preparation
// must capture the user intention synchronously.
const repository = Object.freeze({
  enqueue: async draft => {
    const record = await (
      await getRepository()
    ).enqueue(draft);

    publishOutboxChange(record, 'enqueued');

    return record;
  },

  get: async (...args) =>
    (await getRepository()).get(...args),

  list: async (...args) =>
    (await getRepository()).list(...args),

  transition: async (...args) => {
    const record = await (
      await getRepository()
    ).transition(...args);

    publishOutboxChange(
      record,
      record.status === 'completed'
        ? 'completed'
        : 'transition'
    );

    return record;
  }
});

export async function readPendingOutbox(projectUrl, scope) {
  if (!scope?.userId || !scope?.hid) return [];

  const owner = createOutboxScope(
    projectUrl,
    scope.userId,
    scope.hid
  );

  return unfinishedOperations(
    await repository.list(owner)
  );
}

export function createDurableWriteCoordinator({
  supabase,
  projectUrl,
  publicKey,
  dataRef,
  queueRef,
  mutationRef,
  pendingAdjustmentRef,
  fileActionRef,
  processingRef,
  logoutPendingRef,
  setMutationBusy,
  setAdjustmentPending,
  setMessage,
  captureScope,
  isCurrentScope,
  getConfirmedRows,
  getRealtimeRevision,
  commitConfirmedRows,
  outboxCycleRef,
  notifyOutboxChanged,
  canDispatch = () => true,
  verifyStorageVersion = false,
  getPendingProjection,
  publishPendingProjection,
  clearPendingProjection,
  outboxRefreshRef
}) {
  function requestOutboxRefresh(
    { refresh = true } = {}
  ) {
    const scope = captureScope();

    if (!isCurrentScope(scope)) return;

    const previous = outboxRefreshRef.current;

    outboxRefreshRef.current = {
      scope,
      inspect: true,
      refresh: refresh || (
        sameScope(previous?.scope, scope) &&
        previous.refresh
      )
    };

    // A real external change may justify a fresh
    // runtime inspection, but cannot reset a persisted
    // operation's submission attempts.
    outboxCycleRef.current = null;

    notifyOutboxChanged();
  }
  function offline() {
    return globalThis.navigator?.onLine === false ||
      !canDispatch();
  }
  function sameScope(first, second) {
    return first?.userId === second.userId &&
      first?.hid === second.hid &&
      first?.epoch === second.epoch &&
      first?.loadEpoch === second.loadEpoch;
  }

  async function getOutboxSchedule() {
    const activeScope = captureScope();

    if (!isCurrentScope(activeScope)) return null;

    if (logoutPendingRef.current) return null;


    const pending = pendingAdjustmentRef.current;

    // An intention that never reached IndexedDB must
    // not be treated as an accepted durable operation.
    if (pending?.draft && !pending.accepted) {
      return null;
    }

    const last = outboxCycleRef.current;

    const cycle = sameScope(last?.scope, activeScope)
      ? last.cycle
      : null;

    const online =
      globalThis.navigator?.onLine !== false;

    const requested = outboxRefreshRef.current;

    const refreshRequest =
      sameScope(requested?.scope, activeScope)
        ? requested
        : null;

    if (!online || !canDispatch()) {
      // Local queue inspection is allowed offline.
      return refreshRequest?.inspect ? 0 : null;
    }

    if (
      cycle?.outcome === 'runtime_error' ||
      cycle?.outcome === 'worker_busy'
    ) {
      return nextOutboxWake({ cycle, online });
    }

    const owner = createOutboxScope(
      projectUrl,
      activeScope.userId,
      activeScope.hid
    );

    if (refreshRequest) {
      const blocked = [
        'authorization_required',
        'storage_contract_changed',
        'storage_format_mismatch',
        'auth_required',
        'coordination_unavailable',
        'storage_error',
        'inactive'
      ].includes(cycle?.outcome);

      if (!blocked) return 0;
    }

    const records = await repository.list(owner);

    if (!isCurrentScope(activeScope)) return null;

    return nextOutboxWake({
      records,
      cycle,
      online: globalThis.navigator?.onLine !== false
    });
  }
  function pendingMessage(outcome) {
    switch (outcome) {
      case 'storage_contract_changed':
        return 'Das Speicherformat konnte nicht bestätigt werden. Bitte den Haushalt erneut laden. Lokale Vorgänge bleiben gespeichert.';

      case 'storage_format_mismatch':
        return 'Ein lokaler Vorgang gehört zu einem anderen Speicherformat und bleibt gespeichert.';

      case 'authorization_required':
      case 'auth_required':
        return 'Anmeldung erforderlich. Lokale Vorg\u00e4nge bleiben gespeichert.';

      case 'conflict':
        return 'Synchronisierungskonflikt. Der lokale Vorgang bleibt gespeichert.';

      case 'failed':
        return 'Synchronisierung fehlgeschlagen. Der lokale Vorgang bleibt gespeichert.';

      case 'coordination_unavailable':
        return 'Sichere Synchronisierung wird von diesem Browser nicht unterst\u00fctzt.';

      case 'worker_busy':
        return 'Ein anderer Tab synchronisiert den Haushalt.';

      default:
        return 'Lokal gespeichert. Synchronisierung ausstehend.';
    }
  }

  function start(prepare, onSuccess, automatic = false, scheduled = false) {
    const activeScope = captureScope();

    if (
      !isCurrentScope(activeScope) ||
      logoutPendingRef.current ||
      mutationRef.current ||
      (processingRef.current && !automatic) ||
      (fileActionRef.current && !prepare)
    ) {
      return Promise.resolve(false);
    }

    const previousPending = pendingAdjustmentRef.current;

    const mayAppend =
      offline() &&
      getPendingProjection()?.queueable === true &&
      (
        !previousPending?.draft ||
        previousPending.accepted === true
      );

    if (prepare && previousPending && !mayAppend) {
      setMessage(
        'Bitte zuerst den ausstehenden Vorgang synchronisieren.'
      );

      return Promise.resolve(false);
    }

    if (!scheduled) {
      // Explicit user actions may start a new runtime
      // retry cycle. Persisted retry limits are unchanged.
      outboxCycleRef.current = null;
    }

    const token = Symbol('outbox-write');

    mutationRef.current = token;
    setMutationBusy(true);

    const current = () =>
      isCurrentScope(activeScope) &&
      mutationRef.current === token &&
      !logoutPendingRef.current;

    function release() {
      if (mutationRef.current === token) {
        mutationRef.current = null;
        setMutationBusy(false);
      }
    }

    let owner;
    let runtime;
    let pending = pendingAdjustmentRef.current;

    try {
      owner = createOutboxScope(
        projectUrl,
        activeScope.userId,
        activeScope.hid
      );

      runtime = createOutboxRuntime({
        repository,
        scope: owner,
        publicKey,
        authClient: supabase,
        isCurrent: current,
        getConfirmedRows: () => {
          const projection = offline()
            ? getPendingProjection()
            : null;

          return projection?.queueable
            ? projection.rows
            : getConfirmedRows();
        },
        getConfirmedView: () => {
          const projection = offline()
            ? getPendingProjection()
            : null;

          return projection?.queueable
            ? fromRows(structuredClone(projection.rows))
            : dataRef.current;
        },
        getRealtimeRevision,
        commitConfirmedRows,
        storageVersion: dataRef.current.storageVersion ?? 1,
        verifyStorageVersion,
        persistSnapshot: dataRef.current.storageVersion === 2 ? undefined : (scope, rows, observedAt) =>
          saveOfflineSnapshot(
            scope,
            rows,
            { observedAt }
          )
      });

      if (prepare) {
        const draft = prepare(runtime, activeScope);

        if (draft === null) {
          release();

          try {
            onSuccess?.();
          } catch {
            setMessage('Bitte die Ansicht aktualisieren.');
          }

          return Promise.resolve(true);
        }

        pending = {
          scope: activeScope,
          draft,
          accepted: false,
          onSuccess
        };

        pendingAdjustmentRef.current = pending;
      } else if (!pending) {
        // Restore durable work without reconstructing UI closures.
        pending = {
          scope: activeScope,
          draft: null,
          accepted: false,
          onSuccess: null
        };

        pendingAdjustmentRef.current = pending;
      }

      setAdjustmentPending(true);
    } catch {
      release();

      setMessage(
        'Vorgang konnte nicht vorbereitet werden. Bitte Cloud-Daten pr\u00fcfen.'
      );

      return Promise.resolve(false);
    }

    async function run() {
      let callback;
      let receipt;
      let completedHere = false;
      let locallyAccepted = false;
      let outcome = 'pending';

      try {
        if (!current()) return false;

        if (!offline()) {
          clearPendingProjection();
        }

        if (pending.draft && !pending.accepted) {
          const accepted = await runtime.accept(
            pending.draft
          );

          pending.accepted = true;

          if (!accepted.active || !current()) {
            return false;
          }

          setMessage(
            'Lokal gespeichert. Synchronisierung l\u00e4uft.'
          );
        }

        const requested = outboxRefreshRef.current;

        if (sameScope(requested?.scope, activeScope)) {
          if (offline()) {
            // Inspect the durable queue locally, but keep
            // any required server refresh for reconnection.
            if (outboxRefreshRef.current === requested) {
              outboxRefreshRef.current = requested.refresh
                ? {
                    ...requested,
                    inspect: false
                  }
                : null;
            }
          } else {
            if (requested.refresh) {
              const refreshed =
                await runtime.refreshConfirmed();

              if (!current()) return false;

              if (refreshed.outcome !== 'refreshed') {
                outcome = refreshed.outcome;
                setMessage(pendingMessage(outcome));
                return false;
              }
            }

            // Do not lose a notification that arrived
            // while the authoritative read was in flight.
            if (outboxRefreshRef.current === requested) {
              outboxRefreshRef.current = null;
            }
          }
        }

        // Bound each cycle so a large restored queue cannot
        // monopolize the application indefinitely.
        for (let step = 0; step < 32; step++) {
          if (!current()) return false;

          const records = await repository.list(owner);

          if (!current()) return false;

          const head = records.find(
            record => record.status !== 'completed'
          );

          if (!head) {
            outcome = 'idle';
            break;
          }

          if (
            globalThis.navigator?.onLine === false ||
            !canDispatch()
          ) {
            outcome = 'offline';
            break;
          }

          const result = await runtime.processNext();

          if (!current()) return false;

          outcome = result.outcome;

          if (outcome === 'completed') {
            if (
              result.operationId ===
              pending.draft?.operationId
            ) {
              completedHere = true;
            }

            continue;
          }

          if (outcome === 'confirmed') {
            const saved = await repository.get(
              owner,
              result.operationId
            );

            if (!current()) return false;

            if (saved?.status === 'completed') {
              continue;
            }

            if (
              saved?.status === 'confirmed' &&
              !saved.failure
            ) {
              continue;
            }
          }

          // A blocked head must not be bypassed.
          break;
        }

        const records = await repository.list(owner);

        if (!current()) return false;

        const unfinished = records.some(
          record => record.status !== 'completed'
        );

        const target = pending.draft
          ? records.find(
              record =>
                record.operationId ===
                pending.draft.operationId
            )
          : null;

        if (offline() && unfinished) {
          const raw = getConfirmedRows();

          if (Array.isArray(raw)) {
            const projection = projectPendingRows(
              raw,
              records
            );

            publishPendingProjection(projection);

            if (
              target &&
              projection.queueable &&
              projection.projectedIds.includes(
                target.operationId
              )
            ) {
              // Simple projected intentions may clear their
              // input controls after durable local acceptance.
              // Receipt-dependent workflows never enter here.
              locallyAccepted = true;
              callback = pending.onSuccess;
              pending.onSuccess = null;
            }
          }
        } else {
          clearPendingProjection();
        }

        if (target?.status === 'completed') {
          receipt = target.receipt;

          if (completedHere) {
            callback = pending.onSuccess;
          } else {
            // Another tab may have reconciled its own view.
            // Do not execute a callback against an unverified view.
            setMessage(
              'Vorgang bereits synchronisiert. Bitte Cloud-Daten erneut laden.'
            );
          }

          pending.onSuccess = null;
        }

        if (!unfinished) {
          pendingAdjustmentRef.current = null;
          setAdjustmentPending(false);

          if (!target || completedHere) {
            setMessage(
              target
                ? 'Änderungen gespeichert.'
                : ''
            );
          }
        } else {
          setMessage(pendingMessage(outcome));
        }

        return locallyAccepted || (
          !unfinished &&
          (!pending.draft || target?.status === 'completed')
        );
      } catch {
        outcome = pending.draft && !pending.accepted
          ? 'storage_error'
          : 'runtime_error';

        if (current()) {
          setMessage(
            pending.accepted
              ? 'Synchronisierung nicht abgeschlossen. Lokale Vorg\u00e4nge bleiben gespeichert.'
              : 'Lokale Speicherung oder Wiederherstellung fehlgeschlagen. Bitte erneut versuchen.'
          );
        }

        return false;
      } finally {
        if (current()) {
          const previous = outboxCycleRef.current;

          outboxCycleRef.current = {
            scope: activeScope,
            cycle: recordRetryCycle(
              sameScope(previous?.scope, activeScope)
                ? previous.cycle
                : null,
              outcome
            )
          };

          notifyOutboxChanged();
        }

        release();

        // UI callbacks are not part of the durable operation.
        // Execute only after the operation is reconciled and
        // the original scope remains active.
        if (
          callback &&
          isCurrentScope(activeScope) &&
          !logoutPendingRef.current
        ) {
          try {
            callback(receipt);

            if (locallyAccepted) {
              setMessage(
                'Lokal gespeichert. Synchronisierung ausstehend.'
              );
            }
          } catch {
            setMessage(
              'Änderungen gespeichert. Bitte die Ansicht aktualisieren.'
            );
          }
        }
      }
    }

    queueRef.current = queueRef.current.then(run, run);

    return queueRef.current;
  }

  function update(
    mutator,
    onSuccess,
    _retry,
    automatic = false,
    attachments = []
  ) {
    if (dataRef.current.storageVersion === 2) return Promise.resolve(false);
    return start(
      runtime => attachFilesToDraft(
        runtime.prepareMutation(
          mutator,
          crypto.randomUUID()
        ),
        attachments
      ),
      onSuccess,
      automatic
    );
  }

  function adjustInventory(id, quantity, delta, onSuccess) {
    if (dataRef.current.storageVersion === 2) {
      if (quantity === 'opened' && delta === -1) {
        const data = dataRef.current;
        const stock = data.stock?.find(item => item.id === id);
        const request = { stockId: id, mode: 'consumeOpened', expected: observeNormalizedStock(data, stock), changes: null };
        if (isNormalizedStockEdit(request)) return runInventoryWorkflow('edit_normalized_stock', request, onSuccess);
        setMessage('Keine geöffnete Packung zum Verbrauchen vorhanden.');
        return Promise.resolve(false);
      }
      if (quantity !== 'closed') {
        setMessage('Diese Mengenänderung wird im neuen Speicherformat nicht unterstützt.');
        return Promise.resolve(false);
      }
      return runInventoryWorkflow('adjust_normalized_closed_stock', { stockId: id, delta }, onSuccess);
    }
    return start(
      (runtime, scope) => runtime.prepareInventory(
        createInventoryAdjustment(
          scope.hid,
          id,
          quantity,
          delta
        )
      ),
      onSuccess
    );
  }

  function runInventoryWorkflow(
    action,
    payload,
    onSuccess,
    attachments = [],
    operationId
  ) {
    if ((dataRef.current.storageVersion === 2) !== isNormalizedInventoryWorkflow(action)) {
      setMessage('Der Vorgang ist mit dem Speicherformat nicht kompatibel.');
      return Promise.resolve(false);
    }
    return start(
      (runtime, scope) => attachFilesToDraft(
        runtime.prepareInventory(
          createInventoryWorkflow(
            scope.hid,
            action,
            payload,
            operationId
          )
        ),
        attachments
      ),
      onSuccess
    );
  }

  function registerNormalizedPurchase(request, onSuccess) {
    // The purchase identity is stable across explicit form retries.
    return runInventoryWorkflow('register_normalized_purchase', request, onSuccess, [], request.id);
  }

  async function readReviewRecords() {
    const scope = captureScope();

    if (!isCurrentScope(scope)) return [];

    const records = await readPendingOutbox(
      projectUrl,
      scope
    );

    return isCurrentScope(scope) ? records : [];
  }

  function controlQueue(action, reviewed) {
    const scope = captureScope();

    if (
      !isCurrentScope(scope) ||
      mutationRef.current ||
      fileActionRef.current ||
      processingRef.current ||
      logoutPendingRef.current
    ) {
      return Promise.resolve(false);
    }

    const pending = pendingAdjustmentRef.current;

    if (pending?.draft && !pending.accepted) {
      // Preserve the exact prepared draft on storage retry.
      return action === 'retry'
        ? start(null, null)
        : Promise.resolve(false);
    }

    if (offline()) {
      return action === 'retry'
        ? start(null, null)
        : Promise.resolve(false);
    }

    const locks = globalThis.navigator?.locks;

    if (!locks || typeof locks.request !== 'function') {
      setMessage(
        'Sichere Synchronisierung nicht verf\u00fcgbar.'
      );

      return Promise.resolve(false);
    }

    const owner = createOutboxScope(
      projectUrl,
      scope.userId,
      scope.hid
    );

    const token = Symbol('outbox-review');

    mutationRef.current = token;
    setMutationBusy(true);

    const current = () =>
      isCurrentScope(scope) &&
      mutationRef.current === token &&
      !logoutPendingRef.current;

    async function run() {
      let refresh = false;

      try {
        const changed = await locks.request(
          outboxWorkerLockName(owner),
          {
            mode: 'exclusive',
            ifAvailable: true
          },
          async lock => {
            if (!lock || !current()) return false;

            const records = await repository.list(owner);

            if (!current()) return false;

            if (action === 'discard') {
              const db = await getRepository();

              if (!current()) return false;

              await db.discardRejectedQueue(
                owner,
                reviewed
              );

              // The deletion is committed before the
              // cross-tab notification is published.
              publishOutboxChange(owner, 'completed');

              if (current()) {
                pendingAdjustmentRef.current = {
                  scope,
                  draft: null,
                  accepted: false,
                  onSuccess: null
                };

                clearPendingProjection();
                setAdjustmentPending(true);

                setMessage(
                  'Konflikt verworfen. Cloud-Bestand wird neu geladen.'
                );
              }

              return true;
            }

            const head = unfinishedOperations(records)[0];
            const event = manualRetryEvent(head);

            if (event) {
              await repository.transition(
                owner,
                head.operationId,
                head.revision,
                {
                  type: event,
                  now: Date.now(),
                  jitter: Math.random()
                }
              );
            }

            return true;
          }
        );

        refresh = changed && current();

        if (!changed && current()) {
          setMessage(
            'Ein anderer Tab synchronisiert den Haushalt. Bitte erneut versuchen.'
          );
        }

        return changed;
      } catch {
        if (current()) {
          setMessage(
            'Vorgang konnte nicht bearbeitet werden. Bitte Warteschlange erneut pr\u00fcfen.'
          );
        }

        return false;
      } finally {
        if (mutationRef.current === token) {
          mutationRef.current = null;
          setMutationBusy(false);
        }

        if (refresh && isCurrentScope(scope)) {
          requestOutboxRefresh({ refresh: true });
        }
      }
    }

    queueRef.current = queueRef.current.then(run, run);

    return queueRef.current;
  }

  function retryInventoryAdjustment() {
    return controlQueue('retry');
  }

  function discardConflict(reviewed) {
    return controlQueue('discard', reviewed);
  }

  function resumeOutbox() {
    return start(null, null, false, true);
  }

  return Object.freeze({
    update,
    adjustInventory,
    runInventoryWorkflow,
    registerNormalizedPurchase,
    retryInventoryAdjustment,
    resumeOutbox,
    requestOutboxRefresh,
    getOutboxSchedule,
    readReviewRecords,
    discardConflict
  });
}
