import { createInventoryAdjustment, confirmInventoryAdjustment, readInventoryAdjustment, isRejectedAdjustment } from '../../services/inventoryOperations.js';
import { createInventoryWorkflow, confirmInventoryWorkflow, workflowRecords, readInventoryWorkflow } from '../../services/inventoryWorkflows.js';
import { hasUnavailableFreezerAssignment } from '../freezer/freezerLayoutRules.js';

// Coordinate writes through the existing shared operation references.
// Do not allocate a second queue or mutation lock here.
export function createWriteCoordinator({
  supabase,
  dataRef,
  queueRef,
  mutationRef,
  retryFormsRef,
  pendingAdjustmentRef,
  adjustmentReadRef,
  fileActionRef,
  processingRef,
  logoutPendingRef,
  setMutationBusy,
  setAdjustmentPending,
  setMessage,
  captureScope,
  isCurrentScope,
  commit,
  normalize,
  syncAutoShopping,
  KINDS,
  KEY_BY_KIND,
  CLIENT_ID
}) {
  function formRetry(kind, values) {
    return { kind, signature: JSON.stringify(values) };
  }

  function buildChanges(prev, next, hid) {
    const upserts = [];
    const deletes = [];
    const originals = new Map();
    const now = new Date().toISOString();
    for (const [key, kind] of Object.entries(KINDS)) {
      const before = new Map(prev[key].map(x => [x.id, x]));
      const after = new Set();
      for (const item of next[key]) {
        after.add(item.id);
        if (!before.has(item.id) || JSON.stringify(before.get(item.id)) !== JSON.stringify(item)) {
          originals.set(key + ':' + item.id, JSON.stringify(before.get(item.id)));
          upserts.push({ household_id: hid, id: item.id, kind, data: item, client: CLIENT_ID, updated_at: now });
        }
      }
      for (const id of before.keys()) {
        if (!after.has(id)) {
          originals.set(key + ':' + id, JSON.stringify(before.get(id)));
          deletes.push({ key, id });
        }
      }
    }
    return { upserts, deletes, originals };
  }

  function hasRetryConflict(operation) {
    const currentValue = (key, id) => JSON.stringify(dataRef.current[key].find(x => x.id === id));
    return (!operation.upsertsDone && operation.upserts.some(row => {
      const key = KEY_BY_KIND[row.kind];
      const value = currentValue(key, row.id);
      return value !== operation.originals.get(key + ':' + row.id) && value !== JSON.stringify(row.data);
    })) || operation.deletes.some(({ key, id }) => {
      const value = currentValue(key, id);
      return value !== undefined && value !== operation.originals.get(key + ':' + id);
    });
  }

  // Merge only confirmed records, not a stale full snapshot from before the request.
  function applyConfirmed(upserts, deletes, authoritative = true) {
    if (!upserts.length && !deletes.length) return;
    const next = structuredClone(dataRef.current);
    for (const row of upserts) {
      const key = KEY_BY_KIND[row.kind];
      const index = next[key].findIndex(x => x.id === row.id);
      if (index < 0) next[key].push(row.data);
      else next[key][index] = row.data;
    }
    for (const { key, id } of deletes) {
      next[key] = next[key].filter(x => x.id !== id);
    }
    // RPC reconciliation supplies actual server rows.
    // Legacy direct writes only acknowledge the request and
    // may be affected by database triggers. Do not treat
    // their submitted payload as an authoritative snapshot.
    commit(
      normalize(next),
      authoritative
        ? {
            upserts,
            deletedIds: deletes.map(record => record.id)
          }
        : undefined
    );
  }

  // Demo operations remain synchronous. Cloud operations are committed only after acknowledgement.
  // Retain the exact failed form payload in memory for an explicit retry, never auto-replay it.
  function update(mutator, onSuccess, retry, automatic = false) {
    if (dataRef.current.storageVersion === 2) {
      setMessage('Diese Änderung benötigt einen kompatiblen Speichervorgang.');
      return false;
    }
    if (!supabase) {
      const next = structuredClone(dataRef.current);
      mutator(next);
      if (hasUnavailableFreezerAssignment(dataRef.current, next)) {
        setMessage('Die ausgewählte Box existiert nicht mehr. Bitte erneut zuordnen oder die Zuordnung aufheben.');
        return false;
      }
      syncAutoShopping(next);
      if (!commit(next)) return false;
      onSuccess?.();
      return true;
    }

    const scope = captureScope();
    if (!isCurrentScope(scope) || logoutPendingRef.current || mutationRef.current || pendingAdjustmentRef.current || (processingRef.current && !automatic)) {
      setMessage('Bitte warten, bis der Haushalt verbunden und der aktuelle Vorgang beendet ist.');
      return Promise.resolve(false);
    }
    const token = Symbol();
    mutationRef.current = token;
    setMutationBusy(true);
    setMessage('');
    const current = () => isCurrentScope(scope) && mutationRef.current === token;
    const release = () => {
      if (mutationRef.current === token) {
        mutationRef.current = null;
        setMutationBusy(false);
      }
    };

    const run = async () => {
      let operation;
      try {
        if (!current()) return false;
        operation = retry ? retryFormsRef.current.get(retry.kind) : null;
        if (operation && operation.signature !== retry.signature) {
          setMessage('Der vorige Speicherversuch ist nicht bestätigt. Bitte mit den ursprünglichen Eingaben erneut versuchen oder den Cloud-Bestand prüfen.');
          return false;
        }
        if (operation && hasRetryConflict(operation)) {
          setMessage('Fehler bei der Synchronisierung: Der Bestand wurde inzwischen geändert. Bitte den Cloud-Bestand prüfen.');
          return false;
        }
        if (!operation) {
          const prev = dataRef.current;
          const next = structuredClone(prev);
          mutator(next);
          operation = { ...buildChanges(prev, next, scope.hid), signature: retry?.signature, onSuccess, upsertsDone: false };
          if (retry) retryFormsRef.current.set(retry.kind, operation);
        }
        if (!operation.upsertsDone && operation.upserts.length) {
          const { error } = await supabase.from('household_items').upsert(operation.upserts, { onConflict: 'household_id,id' });
          if (!current()) return false;
          if (error) throw error;
          operation.upsertsDone = true;
          applyConfirmed(operation.upserts, [], false);
        }
        if (operation.deletes.length) {
          if (!current()) return false;
          const { error } = await supabase.from('household_items').delete().eq('household_id', scope.hid).in('id', operation.deletes.map(x => x.id));
          if (!current()) return false;
          if (error) throw error;
          applyConfirmed([], operation.deletes, false);
        }
        if (retry) retryFormsRef.current.delete(retry.kind);
      } catch (error) {
        if (current()) {
          const detail = operation?.upsertsDone ? ' Ein Teil wurde bereits gespeichert.' : '';
          setMessage('Fehler bei der Synchronisierung: ' + (error.message || error) + detail + ' Bitte erneut versuchen.');
        }
        return false;
      } finally {
        release();
      }
      if (!isCurrentScope(scope)) return false;
      // Do not turn a confirmed database write into a failed write if a UI callback fails.
      try {
        setMessage('Änderungen gespeichert.');
        operation.onSuccess?.();
      } catch {
        setMessage('Änderungen gespeichert. Bitte die Ansicht aktualisieren.');
      }
      return true;
    };
    queueRef.current = queueRef.current.then(run);
    return queueRef.current;
  }

  // Use one operation ID for an explicit retry. Never fall back to an absolute quantity write.
  function adjustInventory(id, quantity, delta, onSuccess) {
    return startInventoryOperation(hid => createInventoryAdjustment(hid, id, quantity, delta), onSuccess);
  }

  function runInventoryWorkflow(action, payload, onSuccess, _attachments, operationId) {
    if (action === 'register_normalized_purchase') {
      setMessage('Für diesen Einkauf muss die persistente Warteschlange aktiviert sein.');
      return false;
    }
    return startInventoryOperation(hid => createInventoryWorkflow(hid, action, payload, operationId), onSuccess);
  }

  function startInventoryOperation(createOperation, onSuccess) {
    if (dataRef.current.storageVersion === 2) {
      setMessage('Diese Änderung benötigt die persistente Warteschlange und das neue Speicherformat.');
      return false;
    }
    if (pendingAdjustmentRef.current) return false;
    const scope = captureScope();
    if (!isCurrentScope(scope) || mutationRef.current || fileActionRef.current || processingRef.current || logoutPendingRef.current) {
      setMessage('Bitte warten, bis der aktuelle Vorgang beendet ist.');
      return false;
    }
    const operation = { ...createOperation(scope.hid), scope, onSuccess, submissionAttempts: 0 };
    pendingAdjustmentRef.current = operation;
    setAdjustmentPending(true);
    return retryInventoryAdjustment();
  }

  function retryInventoryAdjustment() {
    const operation = pendingAdjustmentRef.current;
    if (!operation || !isCurrentScope(operation.scope) || mutationRef.current || fileActionRef.current || processingRef.current || logoutPendingRef.current) return false;
    const token = Symbol();
    mutationRef.current = token;
    setMutationBusy(true);
    setMessage('');
    const current = () => isCurrentScope(operation.scope) && mutationRef.current === token && pendingAdjustmentRef.current === operation;
    const clearPending = () => {
      pendingAdjustmentRef.current = null;
      setAdjustmentPending(false);
    };
    const run = async () => {
      try {
        if (!current()) return false;
        if (!operation.confirmed) operation.submissionAttempts += 1;
        if (operation.workflow) await confirmInventoryWorkflow(supabase, operation, current);
        else await confirmInventoryAdjustment(supabase, operation, current);
        if (!current()) return false;

        // The receipt can be historical after a retry. Always read current records.
        // If a matching realtime event arrives during the read, repeat the read.
        let snapshot;
        const ids = operation.workflow ? new Set(workflowRecords(operation).keys()) :
          new Set([operation.request.p_item_id, 'op:' + operation.request.p_operation_id]);
        for (let attempt = 0; attempt < 3; attempt++) {
          const observed = { ids, changed: false };
          adjustmentReadRef.current = observed;
          try {
            snapshot = operation.workflow ? await readInventoryWorkflow(supabase, operation) :
              await readInventoryAdjustment(supabase, operation);
          } finally {
            if (adjustmentReadRef.current === observed) adjustmentReadRef.current = null;
          }
          if (!current()) return false;
          if (!observed.changed) break;
          snapshot = null;
        }
        if (!snapshot) throw new Error('Bestand wurde gleichzeitig geändert.');
        applyConfirmed(snapshot.rows, snapshot.missing.map(([id, kind]) => ({ id, key: KEY_BY_KIND[kind] })));

        // Shopping requirements are derived from confirmed state.
        // Do not write calculated rows after an inventory operation.
        if (!current()) return false;
        clearPending();
      } catch (error) {
        if (current()) {
          const reviewedPurchase = ['register_receipt_purchase', 'register_reviewed_receipt_purchase', 'confirm_reviewed_shopping_purchase'].includes(operation.workflow);
          // A definite first rejection permits correction; a rejection after
          // an uncertain submission must not release its immutable UUID.
          if (!operation.confirmed && (!reviewedPurchase || operation.submissionAttempts === 1) &&
              (isRejectedAdjustment(error) ||
                ((reviewedPurchase || operation.workflow === 'save_kitchen_layout') && error?.code === 'PT409'))) {
            clearPending();
            setMessage('Bestandsänderung abgelehnt: ' + (error.message || error));
          } else {
            setMessage((operation.confirmed ? 'Bestandsänderung gespeichert, Abgleich fehlgeschlagen: ' : 'Bestandsänderung nicht bestätigt: ') + (error.message || error) + ' Bitte erneut versuchen.');
          }
        }
        return false;
      } finally {
        if (mutationRef.current === token) {
          mutationRef.current = null;
          setMutationBusy(false);
        }
      }
      if (!isCurrentScope(operation.scope)) return false;
      try {
        setMessage('Änderungen gespeichert.');
        operation.onSuccess?.(operation.receipt);
      } catch {
        setMessage('Änderungen gespeichert. Bitte die Ansicht aktualisieren.');
      }
      return true;
    };
    queueRef.current = queueRef.current.then(run);
    return queueRef.current;
  }

  return {
    formRetry,
    buildChanges,
    applyConfirmed,
    update,
    adjustInventory,
    runInventoryWorkflow,
    retryInventoryAdjustment
  };
}
