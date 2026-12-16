import { useEffect, useState } from 'react';

// A lock belongs to one effect lifetime. Late requests must never retain a lock.
export function useCookingWakeLock() {
  const [enabled, setEnabled] = useState(true);
  const [status, setStatus] = useState('pending');

  useEffect(() => {
    const api = navigator.wakeLock;
    if (!enabled || typeof api?.request !== 'function') return;

    let disposed = false;
    let pending = false;
    let lock = null;
    let generation = 0;

    function release() {
      generation += 1;
      const current = lock;
      lock = null;
      if (current && !current.released) void current.release().catch(() => {});
    }

    async function acquire() {
      if (disposed || pending || lock || document.visibilityState !== 'visible') return;
      pending = true;
      const attempt = generation;
      setStatus('pending');
      try {
        const acquired = await api.request('screen');
        if (disposed || attempt !== generation || document.visibilityState !== 'visible') {
          if (!acquired.released) await acquired.release();
          return;
        }
        if (acquired.released) {
          setStatus('unavailable');
          return;
        }
        lock = acquired;
        acquired.addEventListener('release', () => {
          if (disposed || lock !== acquired) return;
          lock = null;
          setStatus('released');
          // Do not spin if the OS repeatedly revokes the lock. Retry on visibility or toggle.
        }, { once: true });
        setStatus('active');
      } catch {
        if (!disposed && attempt === generation) setStatus('unavailable');
      } finally {
        pending = false;
        if (!disposed && attempt !== generation && document.visibilityState === 'visible') void acquire();
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'visible') void acquire();
      else {
        release();
        setStatus('released');
      }
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
    // Defer initial request so StrictMode's discarded effect does not request a lock.
    void Promise.resolve().then(acquire);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      release();
    };
  }, [enabled]);

  const supported = typeof navigator.wakeLock?.request === 'function';
  function toggle() {
    setStatus('pending');
    setEnabled(value => !value);
  }
  return { enabled, status: !supported ? 'unsupported' : !enabled ? 'off' : status, toggle };
}
