// Fixed, versioned profile-only scope. Never download raw RPC or Auth records.
const omissions = [
  'household_data', 'personal_household_preferences', 'attachments', 'browser_data',
  'provider_support_logs', 'credentials_and_security_secrets'
];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u;
const record = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const exactKeys = (value, keys) => record(value) && Object.keys(value).length === keys.length &&
  keys.every(key => Object.hasOwn(value, key));
const timestamp = value => typeof value === 'string' && iso.test(value) && Number.isFinite(Date.parse(value));

export function accountProfileExportEnabled(value) {
  return value === 'true';
}

export function serializeAccountProfile(value, expectedUserId) {
  if (!exactKeys(value, ['schemaVersion','scope','generatedAt','account','omissions']) ||
      value.schemaVersion !== 1 || value.scope !== 'own_account_profile' ||
      !timestamp(value.generatedAt) || !Array.isArray(value.omissions) ||
      value.omissions.length !== omissions.length || !omissions.every((entry,index) => value.omissions[index] === entry)) return null;
  const a = value.account;
  if (!exactKeys(a, ['userId','email','emailConfirmedAt','createdAt','updatedAt']) ||
      typeof expectedUserId !== 'string' || !uuid.test(expectedUserId) || a.userId !== expectedUserId ||
      !(a.email === null || typeof a.email === 'string' && a.email.length <= 254) ||
      !(a.emailConfirmedAt === null || timestamp(a.emailConfirmedAt)) ||
      !(a.createdAt === null || timestamp(a.createdAt)) || !(a.updatedAt === null || timestamp(a.updatedAt))) return null;
  return { schemaVersion: 1, scope: 'own_account_profile', generatedAt: value.generatedAt,
    account: { userId: a.userId, email: a.email, emailConfirmedAt: a.emailConfirmedAt,
      createdAt: a.createdAt, updatedAt: a.updatedAt }, omissions: [...omissions] };
}

// No user ID or arbitrary filter is sent to the server. Re-check the active
// UI request after the async reply, before returning any export data.
export async function requestOwnAccountProfile(client, userId, isCurrent) {
  if (!client || !uuid.test(userId ?? '') || !isCurrent()) return { status: 'cancelled' };
  try {
    const { data, error } = await client.rpc('export_own_account_profile');
    if (!isCurrent()) return { status: 'cancelled' };
    if (error) return { status: error.code === 'PT401' ? 'freshSignInRequired' : 'failed' };
    const exportData = serializeAccountProfile(data, userId);
    return exportData ? { status: 'ready', exportData } : { status: 'failed' };
  } catch {
    return { status: isCurrent() ? 'failed' : 'cancelled' };
  }
}

export function downloadAccountProfile(profile) {
  const blob = new Blob([JSON.stringify(profile,null,2) + '\n'], { type:'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  try {
    a.href = url;
    a.download = 'squiroo-account-profile.json'; // never use PII in filenames
    document.body.append(a);
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
