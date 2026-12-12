import { useEffect, useRef, useState } from 'react';
import { fromRows } from '../../domain/householdData.js';
import { localCookedSnapshot, projectLocalCookedMeals } from '../../domain/localCookedMeals.js';
import {
  updateConfirmedSnapshot,
  readConfirmedSnapshot
} from '../../services/outbox/confirmedRows.js';
import { DEMO_CACHE_KEY, readCache, writeCache } from '../../services/localCache.js';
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

    const initial = projectLocalCookedMeals(readCache(DEMO_CACHE_KEY, normalize) ?? demoData());
    syncAutoShopping(initial, { preserveCompleted: true });
    return initial;
  });

  // Keep the latest committed data available to asynchronous operations.
  const dataRef = useRef(null);
  if (dataRef.current === null) dataRef.current = data;

  // Only the verified household lifecycle may assign an active cache key.
  const cacheKeyRef = useRef(null);
  const confirmedSnapshotRef = useRef(null);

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
    clearPendingProjection();
  }

  function getConfirmedRows() {
    return readConfirmedSnapshot(
      confirmedSnapshotRef.current,
      cacheKeyRef.current
    );
  }
  const [cacheWarning, setCacheWarning] = useState(false);

  function commit(next, confirmedChange) {
    if (!client && !writeCache(DEMO_CACHE_KEY, localCookedSnapshot(next))) {
      setCacheWarning(true);
      setMessage('Lokale Speicherung fehlgeschlagen. Bitte erneut versuchen.');
      return false;
    }

    // Keep the raw snapshot separate from the normalized view.
    // Malformed or incomplete tracking data must never become
    // a trusted mutation precondition.
    if (client) {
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

    if (client && cacheKeyRef.current) {
      setCacheWarning(!writeCache(cacheKeyRef.current, next));
    }

    return true;
  }

  // Never persist an unverified cloud snapshot during initialization.
  useEffect(() => {
    if (!client) {
      setCacheWarning(!writeCache(DEMO_CACHE_KEY, localCookedSnapshot(dataRef.current)));
    }
  }, [client]);

  return {
    data: projectedData ?? data,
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
