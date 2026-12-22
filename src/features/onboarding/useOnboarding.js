import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DEMO_CACHE_KEY } from '../../services/localCache.js';
import {
  createOnboardingScope, onboardingStorageKey, readOnboardingProgress,
  saveOnboardingProgress, transitionOnboardingProgress, ONBOARDING_STEPS
} from './onboardingProgress.js';

// The demo cache is initialized by usePersistence, so check before mounting it.
export function isFirstLocalVisit(cloudEnabled, storage) {
  if (cloudEnabled) return false;
  try {
    return (storage ?? globalThis.localStorage).getItem(DEMO_CACHE_KEY) === null;
  } catch {
    return false;
  }
}

// A cloud scope is eligible only with a verified current snapshot. Never derive
// a cloud scope from cached membership, an optimistic projection or a pending write.
export function useOnboarding({ cloudEnabled, verified, projectUrl, userId, householdId, sessionVersion }) {
  const scope = useMemo(() => !cloudEnabled
    ? createOnboardingScope({ mode: 'local' })
    : verified ? createOnboardingScope({ mode: 'cloud', projectUrl, userId, householdId }) : null,
  [cloudEnabled, verified, projectUrl, userId, householdId]);
  const key = onboardingStorageKey(scope);
  const loaded = useMemo(() => ({
    scope, sessionVersion, progress: readOnboardingProgress(scope), step: null, persistFailed: false
  }), [scope, sessionVersion]);
  const [override, setOverride] = useState(null);
  const current = useMemo(() => override?.loaded === loaded ? override : { ...loaded, loaded }, [override, loaded]);
  const currentRef = useRef(null);

  useLayoutEffect(() => {
    currentRef.current = current;
    // A delayed callback from an old session or a disposed view cannot update
    // the next user's guide, even if the same household is later re-entered.
    return () => { currentRef.current = null; };
  }, [current]);

  function change(action) {
    const active = currentRef.current;
    if (!key || active?.loaded !== loaded) return false;
    const progress = transitionOnboardingProgress(active.progress, action);
    if (progress === active.progress) return false;
    const next = {
      ...active, progress,
      step: ['dismiss', 'restart'].includes(action.type) ? null : active.step,
      persistFailed: !saveOnboardingProgress(scope, progress)
    };
    currentRef.current = next;
    setOverride(next);
    return true;
  }

  function visit(step) {
    const active = currentRef.current;
    if (!key || active?.loaded !== loaded || !ONBOARDING_STEPS.includes(step) || active.progress.status !== 'active') return false;
    const next = { ...active, step };
    currentRef.current = next;
    setOverride(next);
    return true;
  }

  function clearVisit() {
    const active = currentRef.current;
    if (active?.loaded !== loaded || !active.step) return;
    const next = { ...active, step: null };
    currentRef.current = next;
    setOverride(next);
  }

  return { key, progress: current.progress, step: current.step, persistFailed: current.persistFailed, change, visit, clearVisit };
}
