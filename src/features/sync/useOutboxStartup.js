import {
  useEffect,
  useEffectEvent
} from 'react';

import {
  createOutboxScope
} from '../../services/outbox/operationContract.js';

import {
  subscribeOutboxChanges
} from '../../services/outbox/outboxNotifications.js';

const MAX_TIMEOUT = 2147483647;

export function useOutboxStartup({
  enabled,
  cloudReady,
  userId,
  householdId,
  membershipId,
  resume,
  inspect,
  wakeVersion,
  blocked,
  projectUrl,
  requestRefresh
}) {
  const resumeLatest = useEffectEvent(() => {
    void resume();
  });

  const inspectLatest = useEffectEvent(() => inspect());

  const refreshLatest = useEffectEvent(change => {
    requestRefresh(change);
  });

  useEffect(() => {
    if (
      !enabled ||
      !cloudReady ||
      !userId ||
      !householdId
    ) {
      return;
    }

    // Restore the pending indicator even when offline.
    resumeLatest();

    const scope = createOutboxScope(
      projectUrl,
      userId,
      householdId,
      membershipId
    );

    const unsubscribe = subscribeOutboxChanges(
      scope,
      change => refreshLatest(change)
    );

    const reconnect = () => {
      // Refresh even when the queue is empty.
      refreshLatest({ refresh: true });
    };

    const inspectVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshLatest({ refresh: false });
      }
    };

    window.addEventListener('online', reconnect);
    document.addEventListener(
      'visibilitychange',
      inspectVisible
    );

    return () => {
      unsubscribe();

      window.removeEventListener('online', reconnect);

      document.removeEventListener(
        'visibilitychange',
        inspectVisible
      );
    };
  }, [
    enabled,
    cloudReady,
    userId,
    householdId,
    membershipId,
    projectUrl
  ]);

  useEffect(() => {
    if (
      !enabled ||
      !cloudReady ||
      !userId ||
      !householdId ||
      blocked
    ) {
      return;
    }

    let active = true;
    let timer;
    let generation = 0;

    async function schedule() {
      const currentGeneration = ++generation;

      clearTimeout(timer);

      try {
        const delay = await inspectLatest();

        if (
          !active ||
          currentGeneration !== generation ||
          delay === null
        ) {
          return;
        }

        // Reinspect very long delays rather than overflowing
        // the browser's signed 32-bit timeout range.
        timer = setTimeout(() => {
          if (!active) return;

          if (delay > MAX_TIMEOUT) {
            void schedule();
          } else {
            resumeLatest();
          }
        }, Math.min(delay, MAX_TIMEOUT));
      } catch {
        // The coordinator already exposes failed recovery.
        // Do not create an unbounded storage-error loop.
      }
    }

    function suspend() {
      generation += 1;
      clearTimeout(timer);
    }

    void schedule();

    window.addEventListener('offline', suspend);
    window.addEventListener('online', schedule);

    return () => {
      active = false;
      suspend();

      window.removeEventListener('offline', suspend);
      window.removeEventListener('online', schedule);
    };
  }, [
    enabled,
    cloudReady,
    userId,
    householdId,
    membershipId,
    wakeVersion,
    blocked
  ]);
}
