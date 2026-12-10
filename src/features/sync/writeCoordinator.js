import { createInventoryAdjustment, confirmInventoryAdjustment, readInventoryAdjustment, isRejectedAdjustment } from '../../services/inventoryOperations.js';
import { createInventoryWorkflow, confirmInventoryWorkflow, workflowRecords, readInventoryWorkflow } from '../../services/inventoryWorkflows.js';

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
  function applyConfirmed(upserts, deletes) {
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
    commit(normalize(next));
  }

  // Demo operations remain synchronous. Cloud operations are committed only after acknowledgement.
  // Retain the exact failed form payload in memory for an explicit retry, never auto-replay it.
  function update(mutator, onSuccess, retry, automatic = false) {
    if (!supabase) {
      const next = structuredClone(dataRef.current);
      mutator(next);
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
          syncAutoShopping(next);
          operation = { ...buildChanges(prev, next, scope.hid), signature: retry?.signature, onSuccess, upsertsDone: false };
          if (retry) retryFormsRef.current.set(retry.kind, operation);
        }
        if (!operation.upsertsDone && operation.upserts.length) {
          const { error } = await supabase.from('household_items').upsert(operation.upserts, { onConflict: 'household_id,id' });
          if (!current()) return false;
          if (error) throw error;
          operation.upsertsDone = true;
          applyConfirmed(operation.upserts, []);
        }
        if (operation.deletes.length) {
          if (!current()) return false;
          const { error } = await supabase.from('household_items').delete().eq('household_id', scope.hid).in('id', operation.deletes.map(x => x.id));
          if (!current()) return false;
          if (error) throw error;
          applyConfirmed([], operation.deletes);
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

  function runInventoryWorkflow(action, payload, onSuccess) {
    return startInventoryOperation(hid => createInventoryWorkflow(hid, action, payload), onSuccess);
  }

  function startInventoryOperation(createOperation, onSuccess) {
    if (pendingAdjustmentRef.current) return false;
    const scope = captureScope();
    if (!isCurrentScope(scope) || mutationRef.current || fileActionRef.current || processingRef.current || logoutPendingRef.current) {
      setMessage('Bitte warten, bis der aktuelle Vorgang beendet ist.');
      return false;
    }
    const operation = { ...createOperation(scope.hid), scope, onSuccess };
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
        if (operation.workflow) await confirmInventoryWorkflow(supabase, operation);
        else await confirmInventoryAdjustment(supabase, operation);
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

        // Shopping recalculation remains separate from the atomic inventory transaction.
        // A retry after a shopping error does not send another inventory adjustment.
        if (operation.workflow || ['closed', 'opened'].includes(operation.request.p_quantity)) {
          const prev = dataRef.current;
          const next = structuredClone(prev);
          syncAutoShopping(next);
          const changes = buildChanges(prev, next, operation.scope.hid);
          const upserts = changes.upserts.filter(row => row.kind === 'shopping');
          const deletes = changes.deletes.filter(row => row.key === 'shopping');
          if (upserts.length) {
            const { error } = await supabase.from('household_items').upsert(upserts, { onConflict: 'household_id,id' });
            if (!current()) return false;
            if (error) throw error;
            applyConfirmed(upserts, []);
          }
          if (deletes.length) {
            const { error } = await supabase.from('household_items').delete().eq('household_id', operation.scope.hid).in('id', deletes.map(row => row.id));
            if (!current()) return false;
            if (error) throw error;
            applyConfirmed([], deletes);
          }
        }
        if (!current()) return false;
        clearPending();
      } catch (error) {
        if (current()) {
          if (!operation.confirmed && isRejectedAdjustment(error)) {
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
