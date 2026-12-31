import { createCookingSession, getCookingRecipe } from './cookingSession.js';

const PREFIX = 'squiroo:cooking-resume:v1:';
const MAX_AGE = 48 * 60 * 60 * 1000;
const MAX_DURATION = 1440 * 60000;

export function cookingDraftScope(project, userId, householdId, membershipId = null) {
  if (membershipId != null && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(membershipId)) return null;
  return project && userId && householdId ? JSON.stringify([project, userId, householdId, ...(membershipId ? [membershipId] : [])]) : null;
}

function read(scope) {
  if (!scope) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(PREFIX + scope));
    if (saved?.version !== 1 || typeof saved.id !== 'string' || typeof saved.mealId !== 'string' ||
      !Number.isFinite(saved.updatedAt) || Date.now() - saved.updatedAt > MAX_AGE ||
      saved.updatedAt > Date.now() + 60000) return null;
    return saved;
  } catch { return null; }
}

function write(scope, draft) {
  if (!scope) return false;
  try {
    localStorage.setItem(PREFIX + scope, JSON.stringify({ ...draft, updatedAt: Date.now() }));
    return true;
  } catch { return false; }
}

// The exact planned cooking instance matters: never resume a draft against
// another cooking slot or a recipe already completed by a peer.
function planSignature(cooks, mealId) {
  return JSON.stringify(cooks.filter(cook => cook.mealId === mealId)
    .map(cook => [cook.id, cook.slot, cook.instanceId ?? null]).sort((a, b) => a[1] - b[1]));
}

export function startCookingDraft(scope, id, meal, cooks, triggerId, slot) {
  return write(scope, { version: 1, id, mealId: meal.id, triggerId, slot,
    revision: createCookingSession(getCookingRecipe(meal)).revision,
    plan: planSignature(cooks, meal.id), portions: meal.portions ?? 0 });
}

export function restoreCookingDraft(scope, meals, cooks) {
  const saved = read(scope);
  if (!saved) return null;
  const meal = meals.find(item => item.id === saved.mealId);
  if (!meal || saved.revision !== createCookingSession(getCookingRecipe(meal)).revision ||
      saved.plan !== planSignature(cooks, meal.id) || saved.portions !== (meal.portions ?? 0)) {
    clearCookingDraft(scope, saved.id);
    return null;
  }
  return saved;
}

export function readCookingDraft(scope, id) {
  const saved = read(scope);
  return saved?.id === id ? saved : null;
}

export function updateCookingDraft(scope, id, patch) {
  const saved = readCookingDraft(scope, id);
  return saved ? write(scope, { ...saved, ...patch }) : false;
}

export function clearCookingDraft(scope, id) {
  if (!scope) return;
  try {
    if (id === undefined || readCookingDraft(scope, id)) localStorage.removeItem(PREFIX + scope);
  } catch { /* Local persistence must not prevent leaving cooking mode. */ }
}

export function restoreCookingTimers(saved) {
  const timers = [];
  const used = new Set();
  for (const timer of Array.isArray(saved?.timers) ? saved.timers : []) {
    if (!Number.isSafeInteger(timer?.id) || timer.id <= 0 || used.has(timer.id) ||
        typeof timer.name !== 'string' || timer.name.length > 80 ||
        !Number.isFinite(timer.duration) || timer.duration < 60000 || timer.duration > MAX_DURATION ||
        !Number.isFinite(timer.remaining) || timer.remaining < 0 || timer.remaining > timer.duration ||
        (timer.deadline !== null && (!Number.isFinite(timer.deadline) || timer.deadline <= 0))) continue;
    used.add(timer.id);
    timers.push({ id: timer.id, name: timer.name, duration: timer.duration,
      remaining: timer.remaining, deadline: timer.deadline });
  }
  return { timers, dismissed: Array.isArray(saved?.dismissed) ? [...new Set(saved.dismissed.filter(id => used.has(id)))] : [],
    soundEnabled: saved?.soundEnabled !== false };
}
