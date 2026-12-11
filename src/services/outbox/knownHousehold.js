import {
  createOutboxScope
} from './operationContract.js';

const VERSION = 1;

function cacheKey(projectUrl, userId) {
  const validated = createOutboxScope(
    projectUrl,
    userId,
    userId
  );

  return 'vorratsmanager:known-household:' +
    JSON.stringify([
      validated.projectScope,
      validated.userId
    ]);
}

export function rememberKnownHousehold(
  projectUrl,
  userId,
  household,
  storage = globalThis.localStorage
) {
  try {
    const scope = createOutboxScope(
      projectUrl,
      userId,
      household.id
    );

    if (
      typeof household.name !== 'string' ||
      !household.name.trim()
    ) {
      return false;
    }

    storage.setItem(
      cacheKey(projectUrl, userId),
      JSON.stringify({
        version: VERSION,
        ...scope,
        name: household.name
      })
    );

    return true;
  } catch {
    return false;
  }
}

export function readKnownHousehold(
  projectUrl,
  userId,
  storage = globalThis.localStorage
) {
  try {
    const raw = storage.getItem(
      cacheKey(projectUrl, userId)
    );

    if (raw === null) return null;

    const record = JSON.parse(raw);

    const scope = createOutboxScope(
      projectUrl,
      userId,
      record.householdId
    );

    if (
      record.version !== VERSION ||
      record.projectScope !== scope.projectScope ||
      record.userId !== scope.userId ||
      typeof record.name !== 'string' ||
      !record.name.trim()
    ) {
      return null;
    }

    // Historical membership is not proof of authorization.
    // Invitation codes and access tokens are not cached.
    return {
      id: scope.householdId,
      name: record.name,
      join_code: ''
    };
  } catch {
    return null;
  }
}

export function forgetKnownHousehold(
  projectUrl,
  userId,
  storage = globalThis.localStorage
) {
  try {
    storage.removeItem(
      cacheKey(projectUrl, userId)
    );

    return true;
  } catch {
    return false;
  }
}
