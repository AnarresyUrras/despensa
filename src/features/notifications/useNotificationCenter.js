import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useHouseholdConsumptionRules } from '../inventory/useHouseholdConsumptionRules.js';
import { consumptionCalendarDate } from '../../domain/inventory/consumptionRules.js';
import { deriveNotifications, notificationStatus } from './notificationRules.js';
import {
  readLocalNotifications, saveLocalNotifications, readPersonalNotifications,
  writeNotificationPreferences, writeNotificationState
} from './notificationPersistence.js';

export function useNotificationCenter({ client, consumptionClient = client, householdId, userId, membershipId, ready, enabled, stock, inventoryVersion, meals, offers, activePromotions }) {
  const scoped = membershipId !== undefined;
  const scopeReady = !scoped || ready;
  const scope = useMemo(() => client
    ? (householdId && userId && (scopeReady && (!scoped || membershipId)) ? { client, householdId, userId, membershipId } : null)
    : { local: true }, [client, householdId, userId, scoped, membershipId, scopeReady]);
  const activeScope = useRef(null);
  const [local, setLocal] = useState(readLocalNotifications);
  const [remote, setRemote] = useState(null);
  const [time, setTime] = useState(Date.now);
  const [savingScope, setSavingScope] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const writing = useRef(null);
  const revision = useRef(0);
  const consumption = useHouseholdConsumptionRules({
    client: consumptionClient, householdId, available: ready, enabled: Boolean(enabled && scope), inventoryVersion
  });

  useLayoutEffect(() => {
    activeScope.current = scope;
    writing.current = null;
    ++revision.current;
    setRemote(null);
    setSavingScope(null);
    setSaveError(null);
    return () => { activeScope.current = null; };
  }, [scope]);

  useEffect(() => {
    if (!enabled) return;
    const updateTime = () => setTime(Date.now());
    const timer = setInterval(updateTime, 15_000);
    document.addEventListener('visibilitychange', updateTime);
    window.addEventListener('focus', updateTime);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', updateTime);
      window.removeEventListener('focus', updateTime);
    };
  }, [enabled]);

  useEffect(() => {
    if (!client || !scope || !ready || !enabled) return;
    let active = true;
    let pending = false;
    async function read() {
      if (!active || pending || writing.current?.scope === scope || navigator.onLine === false || document.visibilityState === 'hidden') return;
      pending = true;
      const version = revision.current;
      try {
        const data = await readPersonalNotifications(client, householdId, userId, membershipId);
        if (active && activeScope.current === scope && version === revision.current) setRemote({ scope, data, error: false });
      } catch {
        if (active && activeScope.current === scope && version === revision.current) setRemote({ scope, data: null, error: true });
      } finally {
        pending = false;
      }
    }
    void read();
    const timer = setInterval(read, 15_000);
    document.addEventListener('visibilitychange', read);
    window.addEventListener('focus', read);
    window.addEventListener('online', read);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
      window.removeEventListener('focus', read);
      window.removeEventListener('online', read);
    };
  }, [client, scope, userId, householdId, membershipId, ready, enabled, refresh]);

  const personal = client ? (scope && remote?.scope === scope && remote?.data) || null : local;
  const items = personal && enabled ? deriveNotifications({
    stock, meals, offers, activePromotions, rules: consumption.confirmed ? consumption.rules : undefined,
    preferences: personal.preferences, today: consumptionCalendarDate(new Date(time))
  }).map(item => ({ ...item, status: notificationStatus(item, personal.states, time) })) : [];
  const canWrite = Boolean(personal && (!client || ready && navigator.onLine !== false) && savingScope !== scope);
  async function save(change, persist) {
    if (!canWrite || activeScope.current !== scope || writing.current?.scope === scope) return false;
    const token = { scope };
    writing.current = token;
    ++revision.current;
    setSavingScope(scope);
    setSaveError(null);
    const next = change(personal);
    try {
      if (client) {
        await persist();
        if (activeScope.current !== scope || writing.current !== token) return false;
        setRemote(previous => previous && previous.scope === scope ? { scope, data: next, error: false } : previous);
      } else {
        saveLocalNotifications(next);
        setLocal(next);
      }
      return true;
    } catch {
      if (activeScope.current === scope && writing.current === token) setSaveError(scope);
      return false;
    } finally {
      if (activeScope.current === scope && writing.current === token) {
        writing.current = null;
        setSavingScope(null);
        setRefresh(previous => previous + 1);
      }
    }
  }

  return {
    items, preferences: personal?.preferences, ready: Boolean(personal), error: Boolean(scope && remote?.scope === scope && remote?.error || scope && saveError === scope),
    canWrite, saving: Boolean(scope && savingScope === scope), forecastsUnavailable: Boolean(client && !consumption.confirmed),
    retry: () => { setRefresh(previous => previous + 1); consumption.retry(); },
    setPreferences: value => save(previous => ({ ...previous, preferences: value }), () => writeNotificationPreferences(client, householdId, userId, value, membershipId)),
    setStatus: (id, status) => {
      const now = Date.now();
      const value = { status, changedAt: new Date(now).toISOString(),
        until: status === 'snoozed' ? new Date(now + 24 * 60 * 60 * 1000).toISOString() : null };
      return save(previous => ({ ...previous, states: new Map(previous.states).set(id, value) }),
        () => writeNotificationState(client, householdId, userId, id, value, membershipId));
    }
  };
}
