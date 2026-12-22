import { describe, expect, test, vi } from 'vitest';
import {
  ONBOARDING_STEPS, createOnboardingScope, onboardingStorageKey,
  initialOnboardingProgress, transitionOnboardingProgress, onboardingSummary,
  readOnboardingProgress, saveOnboardingProgress
} from '../../src/features/onboarding/onboardingProgress.js';

const USER = '00000000-0000-4000-8000-000000000001';
const OTHER_USER = '00000000-0000-4000-8000-000000000002';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000003';
const OTHER_HOUSEHOLD = '00000000-0000-4000-8000-000000000004';
const projectUrl = 'https://fictional.example';
const cloud = (overrides = {}) => createOnboardingScope({
  mode: 'cloud', projectUrl, userId: USER, householdId: HOUSEHOLD, ...overrides
});
const local = createOnboardingScope({ mode: 'local' });
const transition = (state, type, step) => transitionOnboardingProgress(state, { type, step });

function memoryStorage() {
  const values = new Map();
  return {
    getItem: vi.fn(key => values.get(key) ?? null),
    setItem: vi.fn((key, value) => values.set(key, value))
  };
}

describe('onboarding progress', () => {
  test('starts only on explicit action and does not mutate prior progress', () => {
    const initial = initialOnboardingProgress();
    expect(initial.status).toBe('notStarted');
    expect(transition(initial, 'complete', 'firstProduct')).toEqual(initial);
    const started = transition(initial, 'start');
    expect(started).toEqual({ status: 'active', steps: {} });
    const checked = transition(started, 'complete', 'locations');
    expect(checked.steps).toEqual({ locations: 'completed' });
    expect(started.steps).toEqual({});
    expect(initial).toEqual({ status: 'notStarted', steps: {} });
  });

  test('skips and resumes the guide without losing completed work', () => {
    let state = transition(initialOnboardingProgress(), 'start');
    state = transition(state, 'complete', 'firstProduct');
    state = transition(state, 'skip', 'kitchen');
    const dismissed = transition(state, 'dismiss');
    expect(dismissed.status).toBe('dismissed');
    expect(transition(dismissed, 'complete', 'recipes')).toEqual(dismissed);
    expect(transition(dismissed, 'resume')).toEqual(state);
    expect(onboardingSummary(state)).toEqual({ completed: 1, skipped: 1, total: ONBOARDING_STEPS.length });
    expect(transition(dismissed, 'restart')).toEqual({ status: 'active', steps: {} });
  });

  test('dismisses the unopened offer and permits later resume', () => {
    const dismissed = transition(initialOnboardingProgress(), 'dismiss');
    expect(dismissed).toEqual({ status: 'dismissed', steps: {} });
    expect(transition(dismissed, 'resume')).toEqual({ status: 'active', steps: {} });
  });

  test('finishes after resolving all steps, with skips counted separately', () => {
    let state = transition(initialOnboardingProgress(), 'start');
    for (const step of ONBOARDING_STEPS) state = transition(state, step === 'firstProduct' ? 'complete' : 'skip', step);
    expect(state.status).toBe('finished');
    expect(onboardingSummary(state)).toEqual({ completed: 1, skipped: ONBOARDING_STEPS.length - 1, total: ONBOARDING_STEPS.length });
    expect(transition(state, 'resume')).toEqual(state);
    expect(transition(state, 'restart')).toEqual({ status: 'active', steps: {} });
  });

  test('rejects unknown steps and prevents repeat actions from losing completion', () => {
    const state = transition(transition(initialOnboardingProgress(), 'start'), 'complete', 'locations');
    expect(transition(state, 'skip', 'locations')).toEqual(state);
    expect(transition(state, 'complete', 'unknown')).toEqual(state);
    expect(transition(state, 'unknown')).toEqual(state);
  });
});

describe('device-local onboarding persistence', () => {
  test('isolates local, project, account and household scopes', () => {
    const storage = memoryStorage();
    const scope = cloud();
    const progress = transition(transition(initialOnboardingProgress(), 'start'), 'complete', 'firstProduct');
    expect(saveOnboardingProgress(scope, progress, storage)).toBe(true);
    expect(readOnboardingProgress(scope, storage)).toEqual(progress);
    expect(readOnboardingProgress(cloud({ projectUrl: 'https://second.example' }), storage)).toEqual(initialOnboardingProgress());
    expect(readOnboardingProgress(cloud({ userId: OTHER_USER }), storage)).toEqual(initialOnboardingProgress());
    expect(readOnboardingProgress(cloud({ householdId: OTHER_HOUSEHOLD }), storage)).toEqual(initialOnboardingProgress());
    expect(readOnboardingProgress(local, storage)).toEqual(initialOnboardingProgress());
    expect(onboardingStorageKey(cloud({ projectUrl: projectUrl + '/' }))).toBe(onboardingStorageKey(scope));
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  test('fails closed until both verified account and household IDs are available', () => {
    const storage = memoryStorage();
    expect(cloud({ userId: undefined })).toBeNull();
    expect(cloud({ householdId: undefined })).toBeNull();
    expect(cloud({ projectUrl: 'https://user:secret@fictional.example' })).toBeNull();
    expect(createOnboardingScope({ mode: 'local', userId: USER })).toBeNull();
    expect(readOnboardingProgress(null, storage)).toEqual(initialOnboardingProgress());
    expect(saveOnboardingProgress(null, initialOnboardingProgress(), storage)).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
  });

  test('ignores malformed records, foreign scope and mismatched versions without writing', () => {
    const storage = memoryStorage();
    const scope = cloud();
    const other = cloud({ userId: OTHER_USER });
    const active = transition(initialOnboardingProgress(), 'start');
    saveOnboardingProgress(other, active, storage);
    const foreignRecord = storage.getItem(onboardingStorageKey(other));
    storage.setItem(onboardingStorageKey(scope), foreignRecord);
    expect(readOnboardingProgress(scope, storage)).toEqual(initialOnboardingProgress());
    for (const value of ['not json', '{}', JSON.stringify({ ...JSON.parse(foreignRecord), version: 99 }),
      JSON.stringify({ ...JSON.parse(foreignRecord), scope: onboardingStorageKey(scope), progress: { status: 'finished', steps: {} } })]) {
      storage.setItem(onboardingStorageKey(scope), value);
      const writes = storage.setItem.mock.calls.length;
      expect(readOnboardingProgress(scope, storage)).toEqual(initialOnboardingProgress());
      expect(storage.setItem).toHaveBeenCalledTimes(writes);
    }
  });

  test('reports storage failure and never silently falls back to another user or demo', () => {
    const broken = {
      getItem() { throw new Error('Storage unavailable'); },
      setItem() { throw new Error('Storage unavailable'); }
    };
    expect(readOnboardingProgress(cloud(), broken)).toEqual(initialOnboardingProgress());
    expect(saveOnboardingProgress(cloud(), initialOnboardingProgress(), broken)).toBe(false);
  });

  test('persists only guide status and step IDs, not household data', () => {
    const storage = memoryStorage();
    expect(saveOnboardingProgress(local, { status: 'active', steps: {}, inventory: [{ name: 'Fictional beans' }] }, storage)).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(saveOnboardingProgress(local, { status: 'active', steps: { firstProduct: 'completed' } }, storage)).toBe(true);
    const saved = JSON.parse(storage.setItem.mock.calls[0][1]);
    expect(Object.keys(saved).sort()).toEqual(['progress', 'scope', 'version']);
    expect(saved.progress).toEqual({ status: 'active', steps: { firstProduct: 'completed' } });
  });
});
