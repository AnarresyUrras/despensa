import { createOutboxScope } from '../../services/outbox/operationContract.js';

// Stable application identifiers, never translated labels or household record IDs.
export const ONBOARDING_STEPS = Object.freeze([
  'locations', 'firstProduct', 'kitchen', 'freezer', 'recipes', 'shopping'
]);

const VERSION = 1;
const PREFIX = 'squiroo:onboarding:v1:';
const statuses = new Set(['notStarted', 'active', 'dismissed', 'finished']);
const stepStatuses = new Set(['completed', 'skipped']);

const isRecord = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const hasExactKeys = (value, keys) => isRecord(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function createOnboardingScope(input) {
  if (input?.mode === 'local' && hasExactKeys(input, ['mode'])) return Object.freeze({ mode: 'local' });
  if (input?.mode !== 'cloud') return null;
  try {
    return Object.freeze({
      mode: 'cloud',
      ...createOutboxScope(input.projectUrl, input.userId, input.householdId)
    });
  } catch {
    return null;
  }
}

export function onboardingStorageKey(scope) {
  if (scope?.mode === 'local' && hasExactKeys(scope, ['mode'])) return PREFIX + 'local';
  if (scope?.mode !== 'cloud' || !hasExactKeys(scope, ['mode', 'projectScope', 'userId', 'householdId'])) return null;
  const validated = createOnboardingScope({
    mode: 'cloud', projectUrl: scope.projectScope, userId: scope.userId, householdId: scope.householdId
  });
  return validated ? PREFIX + 'cloud:' + JSON.stringify([
    validated.projectScope, validated.userId, validated.householdId
  ]) : null;
}

export function initialOnboardingProgress() {
  return { status: 'notStarted', steps: {} };
}

function validProgress(value) {
  if (!hasExactKeys(value, ['status', 'steps']) ||
      !statuses.has(value.status) || !isRecord(value.steps)) return false;
  const entries = Object.entries(value.steps);
  if (!entries.every(([step, status]) => ONBOARDING_STEPS.includes(step) && stepStatuses.has(status))) return false;
  if (value.status === 'notStarted') return entries.length === 0;
  if (value.status === 'finished') return entries.length === ONBOARDING_STEPS.length;
  return entries.length < ONBOARDING_STEPS.length;
}

// This reducer has no application-data writes and no automatic start.
// The caller supplies only an explicit guide action or a confirmed workflow result.
export function transitionOnboardingProgress(previous, action) {
  const state = validProgress(previous) ? previous : initialOnboardingProgress();
  if (action?.type === 'restart') return { status: 'active', steps: {} };
  if (action?.type === 'start' && state.status === 'notStarted') return { ...state, status: 'active' };
  if (action?.type === 'dismiss' && ['notStarted', 'active'].includes(state.status)) return { ...state, status: 'dismissed' };
  if (action?.type === 'resume' && state.status === 'dismissed') return { ...state, status: 'active' };
  if (state.status !== 'active' || !['complete', 'skip'].includes(action?.type) ||
    !ONBOARDING_STEPS.includes(action.step) || state.steps[action.step] === 'completed') return state;
  const steps = { ...state.steps, [action.step]: action.type === 'complete' ? 'completed' : 'skipped' };
  return { status: Object.keys(steps).length === ONBOARDING_STEPS.length ? 'finished' : 'active', steps };
}

export function onboardingSummary(progress) {
  const steps = Object.values(validProgress(progress) ? progress.steps : {});
  return {
    completed: steps.filter(value => value === 'completed').length,
    skipped: steps.filter(value => value === 'skipped').length,
    total: ONBOARDING_STEPS.length
  };
}

export function readOnboardingProgress(scope, storage) {
  const key = onboardingStorageKey(scope);
  if (!key) return initialOnboardingProgress();
  try {
    const record = JSON.parse((storage ?? globalThis.localStorage).getItem(key));
    if (hasExactKeys(record, ['version', 'scope', 'progress']) &&
        record.version === VERSION && record.scope === key && validProgress(record.progress)) {
      return record.progress;
    }
  } catch {
    // Missing or unavailable storage must not resolve another user's progress.
  }
  return initialOnboardingProgress();
}

export function saveOnboardingProgress(scope, progress, storage) {
  const key = onboardingStorageKey(scope);
  if (!key || !validProgress(progress)) return false;
  try {
    (storage ?? globalThis.localStorage).setItem(key, JSON.stringify({
      version: VERSION, scope: key, progress
    }));
    return true;
  } catch {
    return false;
  }
}
