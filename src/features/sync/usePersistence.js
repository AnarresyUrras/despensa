import { useEffect, useRef, useState } from 'react';
import { readStorageSnapshot } from '../../domain/storageSnapshot.js';
import { fromRows } from '../../domain/householdData.js';
import {
  updateConfirmedSnapshot,
  readConfirmedSnapshot
} from '../../services/outbox/confirmedRows.js';
import { DEMO_CACHE_KEY, readCache, writeCache } from '../../services/localCache.js';
import { retireLocalKitchenProvenance } from '../inventory/kitchenAutoLocations.js';
import { syncAutoShopping } from '../shopping/shoppingRequirements.js';

export function usePersistence({
  client,
  emptyData,
  demoData,
  normalize,
  setMessage
}) {
  const [data, setData] = useState(() => {
    if (client) {
      return emptyData();
    }

    const initial = readCache(DEMO_CACHE_KEY, normalize) ?? demoData();
    syncAutoShopping(initial, { preserveCompleted: true });
    return initial;
  });

  // Keep the latest committed data available to asynchronous operations.
  const dataRef = useRef(null);
  if (dataRef.current === null) dataRef.current = data;

  // Only the verified household lifecycle may assign an active cache key.
  const cacheKeyRef = useRef(null);
  const confirmedSnapshotRef = useRef(null);
  const normalizedRowsRef = useRef(null);

  const actionDataRef = useRef(data);
  const pendingProjectionRef = useRef(null);
  const [projectedData, setProjectedData] = useState(null);
  const [canQueueOffline, setCanQueueOffline] = useState(false);

  function clearPendingProjection() {
    pendingProjectionRef.current = null;
    actionDataRef.current = dataRef.current;
    setProjectedData(null);
    setCanQueueOffline(false);
  }

  function publishPendingProjection(projection) {
    const view = fromRows(
      structuredClone(projection.rows)
    );

    pendingProjectionRef.current = projection;
    actionDataRef.current = view;

    setProjectedData(view);
    setCanQueueOffline(projection.queueable);
  }

  function getPendingProjection() {
    return pendingProjectionRef.current;
  }

  function clearConfirmedRows() {
    confirmedSnapshotRef.current = null;
    normalizedRowsRef.current = null;
    clearPendingProjection();
  }

  function getConfirmedRows() {
    if (dataRef.current.storageVersion === 2) {
      return normalizedRowsRef.current ? structuredClone(normalizedRowsRef.current) : null;
    }
    return readConfirmedSnapshot(
      confirmedSnapshotRef.current,
      cacheKeyRef.current
    );
  }
  const [cacheWarning, setCacheWarning] = useState(false);

  function commit(next, confirmedChange) {
    if (!client) next = retireLocalKitchenProvenance(dataRef.current, next);
    if (!client && !writeCache(DEMO_CACHE_KEY, next)) {
      setCacheWarning(true);
      setMessage('Lokale Speicherung fehlgeschlagen. Bitte erneut versuchen.');
      return false;
    }

    // Keep the raw snapshot separate from the normalized view.
    // Malformed or incomplete tracking data must never become
    // a trusted mutation precondition.
    if (client && next.storageVersion === 2) {
      try {
        const rows = confirmedChange?.replaceRows;
        readStorageSnapshot(rows, next.householdId, 2);
        normalizedRowsRef.current = structuredClone(rows);
        confirmedSnapshotRef.current = null;
      } catch {
        clearConfirmedRows();
        return false;
      }
    } else if (client) {
      normalizedRowsRef.current = null;
      try {
        confirmedSnapshotRef.current = updateConfirmedSnapshot(
          confirmedSnapshotRef.current,
          cacheKeyRef.current,
          confirmedChange
        );
      } catch {
        clearConfirmedRows();
      }
    }

    dataRef.current = next;
    clearPendingProjection();
    setData(next);

    if (!client) setCacheWarning(false);

    if (client && next.storageVersion !== 2 && cacheKeyRef.current) {
      setCacheWarning(!writeCache(cacheKeyRef.current, next));
    }

    return true;
  }

  // Never persist an unverified cloud snapshot during initialization.
  useEffect(() => {
    if (!client) {
      setCacheWarning(!writeCache(DEMO_CACHE_KEY, dataRef.current));
    }
  }, [client]);

  return {
    data: projectedData ?? data,
    confirmedData: data,
    dataRef,
    actionDataRef,
    canQueueOffline,
    publishPendingProjection,
    clearPendingProjection,
    getPendingProjection,
    cacheKeyRef,
    cacheWarning,
    setCacheWarning,
    getConfirmedRows,
    clearConfirmedRows,
    commit
  };
}
