import { notificationPreferences } from './notificationRules.js';

const localKey = 'squiroo-notification-center-v1';
const decodePreferences = row => notificationPreferences(row && {
  ...row, expiryDays: row.expiry_days, freezerDays: row.freezer_days, offerDays: row.offer_days
});
const encodePreferences = value => {
  const { expiryDays, freezerDays, offerDays, ...categories } = notificationPreferences(value);
  return { ...categories, expiry_days: expiryDays, freezer_days: freezerDays, offer_days: offerDays };
};
const decodeState = row => ({ status: row.status, changedAt: row.changed_at, until: row.snoozed_until });
const empty = () => ({ preferences: notificationPreferences(), states: new Map() });

export function readLocalNotifications() {
  try {
    const stored = JSON.parse(localStorage.getItem(localKey) || 'null');
    return stored ? { preferences: notificationPreferences(stored.preferences), states: new Map(stored.states) } : empty();
  } catch {
    return empty();
  }
}

export function saveLocalNotifications(value) {
  localStorage.setItem(localKey, JSON.stringify({ ...value, states: [...value.states] }));
}

export async function readPersonalNotifications(client, householdId, userId) {
  const pref = await client.from('notification_preferences').select('*').eq('household_id', householdId).eq('user_id', userId).maybeSingle();
  if (pref.error) throw pref.error;
  const states = new Map();
  let cursor = null;
  for (;;) {
    let query = client.from('notification_personal_state').select('notification_key,status,changed_at,snoozed_until').eq('household_id', householdId).eq('user_id', userId);
    if (cursor !== null) query = query.gt('notification_key', cursor);
    const result = await query.order('notification_key').limit(500);
    if (result.error) throw result.error;
    if (!result.data.length) break;
    for (const row of result.data) states.set(row.notification_key, decodeState(row));
    cursor = result.data.at(-1).notification_key;
  }
  return { preferences: decodePreferences(pref.data), states };
}

export async function writeNotificationPreferences(client, householdId, userId, value) {
  const row = { household_id: householdId, user_id: userId, ...encodePreferences(value) };
  const { error } = await client.from('notification_preferences').upsert(row);
  if (error) throw error;
}

export async function writeNotificationState(client, householdId, userId, id, value) {
  const row = { household_id: householdId, user_id: userId, notification_key: id, status: value.status,
    changed_at: value.changedAt, snoozed_until: value.until };
  const { error } = await client.from('notification_personal_state').upsert(row);
  if (error) throw error;
}
