export const DEMO_CACHE_KEY = 'vorratsmanager:v2:demo';

export function getHouseholdCacheKey(userId, householdId) {
  if (
    typeof userId !== 'string' ||
    typeof householdId !== 'string' ||
    !userId.trim() ||
    !householdId.trim()
  ) {
    return null;
  }

  return `vorratsmanager:v2:user:${encodeURIComponent(userId)}:household:${encodeURIComponent(householdId)}`;
}

export function readCache(key, normalize) {
  if (typeof key !== 'string' || !key.trim()) {
    return null;
  }

  try {
    const raw = localStorage.getItem(key);

    if (raw === null) {
      return null;
    }

    const data = JSON.parse(raw);

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return null;
    }

    return normalize(data);
  } catch {
    return null;
  }
}

export function writeCache(key, data) {
  if (typeof key !== 'string' || !key.trim()) {
    return false;
  }

  try {
    localStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}