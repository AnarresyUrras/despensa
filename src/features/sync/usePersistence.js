import { useEffect, useRef, useState } from 'react';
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

    const initial = readCache(DEMO_CACHE_KEY, normalize) ?? demoData();
    syncAutoShopping(initial, { preserveCompleted: true });
    return initial;
  });

  // Keep the latest committed data available to asynchronous operations.
  const dataRef = useRef(null);
  if (dataRef.current === null) dataRef.current = data;

  // Only the verified household lifecycle may assign an active cache key.
  const cacheKeyRef = useRef(null);
  const [cacheWarning, setCacheWarning] = useState(false);

  function commit(next) {
    if (!client && !writeCache(DEMO_CACHE_KEY, next)) {
      setCacheWarning(true);
      setMessage('Lokale Speicherung fehlgeschlagen. Bitte erneut versuchen.');
      return false;
    }

    dataRef.current = next;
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
      setCacheWarning(!writeCache(DEMO_CACHE_KEY, dataRef.current));
    }
  }, [client]);

  return {
    data,
    dataRef,
    cacheKeyRef,
    cacheWarning,
    setCacheWarning,
    commit
  };
}
