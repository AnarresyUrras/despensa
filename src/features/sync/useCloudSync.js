import { defaultTranslator } from '../../i18n/index.js';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { supabase } from '../../services/supabaseClient.js';

import {
  createOutboxScope
} from '../../services/outbox/operationContract.js';

import {
  readOfflineSnapshot,
  saveOfflineSnapshot
} from '../../services/outbox/offlineSnapshot.js';
import { getHouseholdCacheKey, readCache } from '../../services/localCache.js';
import { loadHouseholdPages, shoppingNeedsRefresh, waitForCloudSubscription } from '../../services/cloudPagination.js';
import { fetchHouseholdStorageContract } from '../../services/storageContract.js';
import { privateMembershipChannel, readMembershipInstance } from '../../services/membershipInstance.js';
import { readStorageSnapshot } from '../../domain/storageSnapshot.js';
import { isNormalizedStorageRow } from '../../domain/normalizedHousehold.js';

export const SHOPPING_REFRESH_INTERVAL_MS = 30_000;
const GATED_RECONNECT_RETRY_MS = 250;
const GATED_RECONNECT_WAIT_MS = 10_000;

export function useCloudSync({
  activeUserRef,
  sessionEpochRef,
  isCurrentSession,
  cacheKeyRef,
  dataRef,
  adjustmentReadRef,
  resetHouseholdUi,
  setMessage,
  t = defaultTranslator.t,
  commit,
  normalize,
  emptyData,
  defaultCategories,
  toRows,
  fromRows,
  KINDS,
  KEY_BY_KIND,
  CLIENT_ID,
  offlineSnapshotsEnabled = false,
  storageContractGateEnabled: gateRequested = false,
  mixedStorageEnabled = false,
  normalizedStorageEnabled = false,
  privateRealtimeEnabled = false,
  canReloadOutbox = () => true,
  reconnectVersion = 0
}) {
  // The mixed build cannot use a cached format as permission to write.
  const storageContractGateEnabled = gateRequested || mixedStorageEnabled;
  const supportedVersions = mixedStorageEnabled ? [1, 2] : normalizedStorageEnabled ? [2] : [1];
  const hidRef = useRef(null);
  const loadEpochRef = useRef(0);
  const channelRef = useRef(null);
  const cancelLoadSubscriptionRef = useRef(null);
  const cancelNormalizedRefreshRef = useRef(null);
  const readyRef = useRef(false);
  const privateMembershipRef = useRef(null);
  const [privateMembershipId, setPrivateMembershipId] = useState(null);
  // Pin across household reloads, including automatic reconnect. This is an
  // in-memory guard only, not a durable outbox migration. The option must stay
  // disabled in production until the following persistent-scope cutover.
  const membershipPinsRef = useRef(new Map());
  const offlineSnapshotRef = useRef(null);
  const gatedOfflineScopeRef = useRef(null);
  const gatedReconnectTimerRef = useRef(null);
  const gatedReconnectDeadlineRef = useRef(0);
  const [offlineReady, setOfflineReady] = useState(false);
  const [gatedReconnectVersion, setGatedReconnectVersion] = useState(0);

  function isOfflineScope(scope) {
    const saved = offlineSnapshotRef.current;

    return Boolean(
      saved &&
      scope.userId &&
      scope.hid &&
      saved.userId === scope.userId &&
      saved.hid === scope.hid &&
      saved.epoch === scope.epoch &&
      saved.loadEpoch === scope.loadEpoch &&
      isCurrentSession(scope.userId, scope.epoch) &&
      hidRef.current === scope.hid &&
      loadEpochRef.current === scope.loadEpoch
    );
  }

  function isOutboxScope(scope) {
    return isCurrentScope(scope) ||
      isOfflineScope(scope);
  }

  function getOfflineRows() {
    return isOfflineScope(captureScope())
      ? structuredClone(offlineSnapshotRef.current.rows)
      : null;
  }
  const realtimeRevisionRef = useRef(null);

  function getRealtimeRevision() {
    return readyRef.current
      ? realtimeRevisionRef.current
      : null;
  }

  const [cloudReady, setCloudReady] = useState(false);
  // Presentation only: an interrupted subscription does not verify a fresh snapshot.
  const [realtimeConfirmed, setRealtimeConfirmed] = useState(false);
  const [cloudLoading, setCloudLoading] = useState(false);

  function captureScope() {
    return {
      userId: activeUserRef.current,
      hid: hidRef.current,
      epoch: sessionEpochRef.current,
      loadEpoch: loadEpochRef.current,
      ...(privateMembershipRef.current ? { membershipId: privateMembershipRef.current } : {})
    };
  }

  function isCurrentScope(scope) {
    return !supabase || (
      !!scope.userId && !!scope.hid && readyRef.current &&
      (!storageContractGateEnabled || navigator.onLine !== false) &&
      isCurrentSession(scope.userId, scope.epoch) &&
      hidRef.current === scope.hid && loadEpochRef.current === scope.loadEpoch &&
      (scope.membershipId ?? null) === privateMembershipRef.current
    );
  }

  function removeRealtimeChannel() {
    privateMembershipRef.current = null;
    setPrivateMembershipId(null);
    offlineSnapshotRef.current = null;
    gatedOfflineScopeRef.current = null;
    clearTimeout(gatedReconnectTimerRef.current);
    gatedReconnectTimerRef.current = null;
    gatedReconnectDeadlineRef.current = 0;
    setOfflineReady(false);
    setRealtimeConfirmed(false);
    realtimeRevisionRef.current = null;
    cancelLoadSubscriptionRef.current?.();
    cancelLoadSubscriptionRef.current = null;
    cancelNormalizedRefreshRef.current?.();
    cancelNormalizedRefreshRef.current = null;
    const channel = channelRef.current;
    channelRef.current = null;
    if (channel) supabase?.removeChannel(channel);
  }

  function closePrivateAccess(scope, message) {
    if (!scope.membershipId || !isCurrentSession(scope.userId, scope.epoch) ||
        hidRef.current !== scope.hid || loadEpochRef.current !== scope.loadEpoch ||
        privateMembershipRef.current !== scope.membershipId) return;
    readyRef.current = false;
    cacheKeyRef.current = null;
    ++loadEpochRef.current;
    removeRealtimeChannel();
    resetHouseholdUi({ preserveTab: true });
    commit(emptyData());
    setCloudReady(false);
    setCloudLoading(false);
    setMessage(message);
  }

  function suspendLegacySync(message) {
    readyRef.current = false;
    cacheKeyRef.current = null;
    removeRealtimeChannel();
    setCloudReady(false);
    setMessage(message);
  }

  function applyRemote(row) {
    if (!row) return;
    if (isNormalizedStorageRow(row)) {
      suspendLegacySync(mixedStorageEnabled
        ? t('sync.cloud.contractChanged')
        : t('sync.cloud.unsupported'));
      return;
    }
    if (row.client === CLIENT_ID) return;
    const key = KEY_BY_KIND[row.kind];
    if (!key || !row.data) return;
    if (adjustmentReadRef.current?.ids.has(row.id)) adjustmentReadRef.current.changed = true;

    const next = structuredClone(dataRef.current);
    const i = next[key].findIndex(x => x.id === row.id);
    if (i >= 0) next[key][i] = row.data;
    else next[key].push(row.data);
    commit(normalize(next), {
      upserts: [row]
    });
  }

  function applyRemoteDelete(old) {
    if (!old?.id) return;
    if (old.household_id && old.household_id !== hidRef.current) return;
    if (adjustmentReadRef.current?.ids.has(old.id)) adjustmentReadRef.current.changed = true;

    const next = structuredClone(dataRef.current);
    let changed = false;
    for (const key of Object.keys(KINDS)) {
      const list = next[key].filter(x => x.id !== old.id);
      if (list.length !== next[key].length) {
        next[key] = list;
        changed = true;
      }
    }
    if (changed) {
      commit(next, {
        deletedIds: [old.id]
      });
    }
  }

  async function loadCloud(hid, userId, { preserveTab = false } = {}) {
    if (!hid || !userId || activeUserRef.current !== userId) return;

    // Historical membership must be checked again before
    // reconnecting an offline household to the cloud.
    if (
      offlineSnapshotsEnabled &&
      offlineSnapshotRef.current &&
      navigator.onLine !== false
    ) {
      const previous = captureScope();

      if (
        !isOfflineScope(previous) ||
        !canReloadOutbox()
      ) {
        return;
      }

      try {
        const identity = await supabase.auth.getUser();

        if (!isOfflineScope(previous)) return;

        if (identity.error) throw identity.error;

        if (identity.data?.user?.id !== userId) {
          throw new Error('Authenticated identity changed');
        }

        const membership = await supabase
          .from('household_members')
          .select('household_id,user_id')
          .eq('household_id', hid)
          .eq('user_id', userId)
          .maybeSingle();

        if (
          !isOfflineScope(previous) ||
          !canReloadOutbox()
        ) {
          return;
        }

        if (membership.error) throw membership.error;

        if (
          membership.data?.household_id !== hid ||
          membership.data?.user_id !== userId
        ) {
          removeRealtimeChannel();
          resetHouseholdUi();
          cacheKeyRef.current = null;
          readyRef.current = false;
          setCloudReady(false);
          commit(emptyData());

          setMessage(
            t('sync.cloud.membershipLost')
          );

          return;
        }
      } catch {
        if (isOfflineScope(previous)) {
          setMessage(
            t('sync.cloud.accessUnconfirmed')
          );
        }

        return;
      }
    }
    const epoch = sessionEpochRef.current;
    const loadEpoch = ++loadEpochRef.current;
    const isCurrentLoad = () => isCurrentSession(userId, epoch) && loadEpochRef.current === loadEpoch && hidRef.current === hid;
    cacheKeyRef.current = null;
    hidRef.current = hid;
    readyRef.current = false;
    removeRealtimeChannel();
    resetHouseholdUi({ preserveTab });
    setCloudReady(false);
    setCloudLoading(true);
    setMessage('');
    const key = getHouseholdCacheKey(userId, hid);

    let verifiedStorageVersion = null;
    const pinKey = JSON.stringify([userId, hid]);
    async function verifyPrivateMembership(stillCurrent = isCurrentLoad) {
      if (!privateRealtimeEnabled || verifiedStorageVersion !== 2) return stillCurrent();
      const verified = await readMembershipInstance(supabase, hid, userId);
      if (!stillCurrent()) return false;
      if (verified.status !== 'ready') {
        throw new Error(t(verified.status === 'lost' ? 'sync.cloud.membershipLost' : 'sync.cloud.accessUnconfirmed'));
      }
      const previous = membershipPinsRef.current.get(pinKey);
      if (previous && previous !== verified.membershipId) {
        throw new Error(t('sync.cloud.membershipLost'));
      }
      membershipPinsRef.current.set(pinKey, verified.membershipId);
      privateMembershipRef.current = verified.membershipId;
      setPrivateMembershipId(verified.membershipId);
      return true;
    }
    async function verifyStorageContract() {
      if (!storageContractGateEnabled) {
        if (normalizedStorageEnabled) throw new Error('Normalized storage requires the contract gate');
        return isCurrentLoad();
      }
      const contract = await fetchHouseholdStorageContract(supabase, hid, supportedVersions);
      if (!isCurrentLoad()) return false;
      if (contract.status === 'ready' && navigator.onLine !== false) {
        if (verifiedStorageVersion !== null && verifiedStorageVersion !== contract.version) {
          throw new Error(t('sync.cloud.contractDuringLoad'));
        }
        verifiedStorageVersion = contract.version;
        return verifyPrivateMembership();
      }
      if (contract.status === 'paused') throw new Error(t('sync.cloud.maintenance'));
      if (contract.status === 'unsupported') throw new Error(t('sync.cloud.unsupported'));
      throw new Error(t('sync.cloud.contractUnconfirmed'));
    }

    // Enabled only after the additive database gate has been deployed.
    // Do not display another scope or make a historical snapshot writable
    // while the version check is pending. The disk copies stay untouched.
    if (storageContractGateEnabled) {
      commit(emptyData());
      if (navigator.onLine === false) {
        gatedOfflineScopeRef.current = captureScope();
        setMessage(t('sync.cloud.offlineGate'));
        setCloudLoading(false);
        return;
      }
      try {
        if (!await verifyStorageContract()) return;
      } catch (error) {
        if (isCurrentLoad()) {
          if (navigator.onLine === false) gatedOfflineScopeRef.current = captureScope();
          setMessage(navigator.onLine === false
            ? t('sync.cloud.offlineGate')
            : error.message);
          setCloudLoading(false);
        }
        return;
      }
    }

    // Pin the verified format for this load, its callbacks, and its cache scope.
    const useNormalizedStorage = verifiedStorageVersion === 2;

    // Read-only fallback: never upload a cached snapshot or infer legacy ownership.
    let cached = useNormalizedStorage ? null : readCache(key, normalize);
    let offlineOwner = null;
    let offlineSnapshot = null;

    if (offlineSnapshotsEnabled && !useNormalizedStorage) {
      try {
        offlineOwner = createOutboxScope(
          import.meta.env.VITE_SUPABASE_URL,
          userId,
          hid
        );

        const snapshot = await readOfflineSnapshot(
          offlineOwner
        );

        if (!isCurrentLoad()) return;

        if (snapshot) {
          cached = fromRows(snapshot.rows);
          offlineSnapshot = snapshot;
        }
      } catch {
        // Fall back to the existing isolated read-only cache.
      }
    }

    if (!isCurrentLoad()) return;

    // Do not establish readiness or a writable cache scope
    // using historical data alone.
    commit(cached ?? emptyData());

    if (
      offlineSnapshotsEnabled && !useNormalizedStorage &&
      navigator.onLine === false
    ) {
      if (offlineSnapshot && !storageContractGateEnabled) {
        offlineSnapshotRef.current = {
          ...captureScope(),
          rows: structuredClone(
            offlineSnapshot.rows
          )
        };

        setOfflineReady(true);

        setMessage(
          t('sync.cloud.offlineLocal')
        );
      } else {
        setMessage(storageContractGateEnabled
          ? t('sync.cloud.offlineNewGate')
          : t('sync.cloud.offlineMissing'));
      }

      setCloudLoading(false);
      return;
    }

    let revision = 0;
    let connected = false;
    let revalidateOnReconnect = false;

    function advanceRevision() {
      revision += 1;
      realtimeRevisionRef.current = connected
        ? revision
        : null;
    }
    // Normalized rows are a transaction-wide snapshot. A Realtime notification
    // invalidates that snapshot, not the current household UI or write scope.
    // Coalesce bursts and keep the subscription intact; only a verified stable
    // read may replace the confirmed rows. The outbox owns reconciliation while
    // a mutation is active.
    let refreshRequested = false;
    let refreshRunning = false;
    let refreshTimer = null;
    const canRefresh = () => isCurrentLoad() && connected && readyRef.current &&
      navigator.onLine !== false && canReloadOutbox();
    function queueNormalizedRefresh() {
      if (!canRefresh()) return;
      refreshRequested = true;
      if (refreshRunning || refreshTimer !== null) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void refreshNormalized();
      }, 0);
    }
    async function refreshNormalized() {
      if (!refreshRequested || !canRefresh()) {
        refreshRequested = false;
        return;
      }
      refreshRequested = false;
      refreshRunning = true;
      const before = dataRef.current;
      const startRevision = revision;
      const stillCurrent = () => canRefresh() && revision === startRevision &&
        dataRef.current === before && before?.storageVersion === 2 &&
        before.householdId === hid;
      try {
        if (!stillCurrent()) return;
        if (!await verifyPrivateMembership(stillCurrent)) return;
        const contract = await fetchHouseholdStorageContract(supabase, hid, [2]);
        if (!stillCurrent()) return;
        if (contract.status !== 'ready') {
          // A changed or unavailable contract must still close the write gate.
          void loadCloud(hid, userId, { preserveTab: true });
          return;
        }
        const rows = await loadHouseholdPages(supabase, hid, {
          storageVersion: 2, isCurrent: stillCurrent
        });
        if (!rows || !stillCurrent()) return;
        const next = readStorageSnapshot(rows, hid, 2);
        const confirmed = await fetchHouseholdStorageContract(supabase, hid, [2]);
        if (!stillCurrent() || !await verifyPrivateMembership(stillCurrent)) return;
        if (confirmed.status !== 'ready' || commit(next, { replaceRows: rows }) !== true) {
          void loadCloud(hid, userId, { preserveTab: true });
        }
      } catch {
        // Preserve the existing fail-closed behavior on an invalid read.
        // Never let a superseded request reset a newer household or write.
        if (stillCurrent()) void loadCloud(hid, userId, { preserveTab: true });
      } finally {
        refreshRunning = false;
        if (refreshRequested) queueNormalizedRefresh();
      }
    }
    cancelNormalizedRefreshRef.current = () => {
      refreshRequested = false;
      clearTimeout(refreshTimer);
      refreshTimer = null;
    };

    try {
      const channel = privateRealtimeEnabled && useNormalizedStorage
        ? privateMembershipChannel(supabase, privateMembershipRef.current, () => {
          if (!isCurrentLoad()) return;
          advanceRevision();
          if (readyRef.current) queueNormalizedRefresh();
        })
        : supabase.channel('items-' + hid)
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'household_items', filter: `household_id=eq.${hid}`
        }, p => {
          if (!isCurrentLoad() || p.eventType === 'DELETE' || p.new?.household_id !== hid) return;
          advanceRevision();

          if (readyRef.current && useNormalizedStorage) {
            queueNormalizedRefresh();
          } else if (readyRef.current) {
            applyRemote(p.new);
          }
        })
        .on('postgres_changes', {
          event: 'DELETE', schema: 'public', table: 'household_items'
        }, p => {
          if (!isCurrentLoad() || p.old?.household_id !== hid) return;
          advanceRevision();

          if (readyRef.current && useNormalizedStorage) {
            queueNormalizedRefresh();
          } else if (readyRef.current) {
            applyRemoteDelete(p.old);
          }
        });
      channelRef.current = channel;
      const subscription = waitForCloudSubscription(channel, status => {
        if (!isCurrentLoad() || channelRef.current !== channel) return;
        if (status === 'SUBSCRIBED') {
          const reconnected = !connected;
          connected = true;

          if (reconnected) advanceRevision();
          if (revalidateOnReconnect && storageContractGateEnabled) {
            revalidateOnReconnect = false;
            gatedOfflineScopeRef.current = captureScope();
            setGatedReconnectVersion(version => version + 1);
          }
        } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
          connected = false;
          setRealtimeConfirmed(false);
          advanceRevision();
          if (storageContractGateEnabled && readyRef.current) {
            readyRef.current = false;
            cacheKeyRef.current = null;
            setCloudReady(false);
            revalidateOnReconnect = true;
          }
        }
      });
      cancelLoadSubscriptionRef.current = subscription.cancel;
      await subscription.ready;
      if (!isCurrentLoad()) return;

      // A change during pagination invalidates the entire scan. Re-read from the
      // start rather than merging stale pages or guessing the order of events.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!connected) throw new Error(t('sync.cloud.realtimeInterrupted'));
        const initialRevision = revision;
        const observedAt = Date.now();
        const rows = await loadHouseholdPages(supabase, hid, { isCurrent: () => isCurrentLoad() && connected, ...(useNormalizedStorage ? { storageVersion: 2 } : {}) });
        if (!isCurrentLoad()) return;
        if (!rows || !connected) throw new Error(t('sync.cloud.realtimeInterrupted'));
        if (revision !== initialRevision) continue;
        if ((storageContractGateEnabled || useNormalizedStorage) && !await verifyStorageContract()) return;
        if (!connected) throw new Error(t('sync.cloud.realtimeInterrupted'));
        if (revision !== initialRevision) continue;
        if (!rows.length && cached && Object.keys(KINDS).some(kind => kind !== 'categories' && cached[kind].length > 0)) {
          throw new Error(t('sync.cloud.unexpectedEmpty'));
        }

        let next;
        if (useNormalizedStorage) {
          next = readStorageSnapshot(rows, hid, verifiedStorageVersion);
        } else if (rows.length) {
          next = fromRows(rows);
        } else {
          // Only a successful, complete, unchanged empty scan may initialize or migrate.
          const { data: old, error: oldError } = await supabase.from('household_data')
            .select('data').eq('household_id', hid).maybeSingle();
          if (!isCurrentLoad()) return;
          if (oldError) throw oldError;
          if (!connected) throw new Error(t('sync.cloud.realtimeInterrupted'));
          if (revision !== initialRevision) continue;
          if (storageContractGateEnabled && !await verifyStorageContract()) return;
          if (!connected) throw new Error(t('sync.cloud.realtimeInterrupted'));
          if (revision !== initialRevision) continue;
          const od = old?.data && Object.keys(old.data).length ? old.data : null;
          next = od?.migrated ? normalize({}) : od ? normalize(od) : emptyData();
          const initialRows = toRows(next, hid);
          if (initialRows.length) {
            // A concurrent initialization must never overwrite already existing records.
            const { error: insError } = await supabase.from('household_items')
              .upsert(initialRows, { onConflict: 'household_id,id', ignoreDuplicates: true });
            if (!isCurrentLoad()) return;
            if (insError) throw new Error(t('sync.cloud.importFailed', { reason: String(insError.message) }));
          }
          if (!connected) throw new Error(t('sync.cloud.realtimeInterrupted'));
          const { error: legacyError } = await supabase.from('household_data')
            .upsert({ household_id: hid, data: { ...(od || {}), migrated: true } });
          if (!isCurrentLoad()) return;
          if (legacyError) throw legacyError;
          // Re-read after initial writes instead of assuming every insert won its race.
          continue;
        }

        if (!useNormalizedStorage && !next.categories.length) {
          const { error: catError } = await supabase.from('household_items')
            .upsert(defaultCategories().map(c => ({ household_id: hid, id: c.id, kind: 'cat', data: c, client: CLIENT_ID })),
              { onConflict: 'household_id,id', ignoreDuplicates: true });
          if (!isCurrentLoad()) return;
          if (catError) throw new Error(t('sync.cloud.categoriesFailed', { reason: String(catError.message) }));
          continue;
        }
        if (!connected) throw new Error(t('sync.cloud.realtimeInterrupted'));
        if (revision !== initialRevision) continue;
        if (offlineOwner) {
          try {
            await saveOfflineSnapshot(
              offlineOwner,
              rows,
              { observedAt }
            );
          } catch {
            if (isCurrentLoad()) {
              setMessage(
                t('sync.cloud.offlineCopyFailed')
              );
            }
          }

          if (!isCurrentLoad()) return;

          if (!connected) {
            throw new Error(t('sync.cloud.realtimeInterrupted'));
          }

          if (revision !== initialRevision) continue;
        }

        if (storageContractGateEnabled && !await verifyStorageContract()) return;
        if (!connected) throw new Error(t('sync.cloud.realtimeInterrupted'));
        if (revision !== initialRevision) continue;
        cacheKeyRef.current = useNormalizedStorage ? null : key;
        const committed = commit(next, {
          replaceRows: rows
        });
        if (useNormalizedStorage && committed !== true) {
          throw new Error(t('sync.cloud.normalizedLoadFailed'));
        }
        readyRef.current = true;
        setRealtimeConfirmed(true);
        setCloudReady(true);
        return;
      }
      throw new Error(t('sync.cloud.changedDuringLoad'));
    } catch (error) {
      if (!isCurrentLoad()) return;
      removeRealtimeChannel();
      readyRef.current = false;
      setCloudReady(false);
      if (storageContractGateEnabled && navigator.onLine === false) {
        gatedOfflineScopeRef.current = captureScope();
        setMessage(t('sync.cloud.offlineGate'));
      } else {
        setMessage(t('sync.cloud.loadFailed', { reason: String(error.message || error) }));
      }
    } finally {
      if (isCurrentLoad()) setCloudLoading(false);
    }
  }

  const verifyForegroundMembership = useEffectEvent(async () => {
    const scope = captureScope();
    if (!scope.membershipId || !isCurrentScope(scope) || navigator.onLine === false ||
        document.visibilityState !== 'visible') return;
    const result = await readMembershipInstance(supabase, scope.hid, scope.userId);
    if (!isCurrentScope(scope)) return;
    if (result.status !== 'ready' || result.membershipId !== scope.membershipId) {
      closePrivateAccess(scope, t(result.status === 'unavailable' ? 'sync.cloud.accessUnconfirmed' : 'sync.cloud.membershipLost'));
    }
  });

  // A retired instance will not receive future notifications. Probes cannot
  // depend on a message from that channel, or on an idle write coordinator.
  useEffect(() => {
    if (!supabase || !privateRealtimeEnabled || !cloudReady) return;
    let checking = false;
    async function check() {
      if (checking) return;
      checking = true;
      try { await verifyForegroundMembership(); }
      finally { checking = false; }
    }
    const timer = window.setInterval(check, SHOPPING_REFRESH_INTERVAL_MS);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [privateRealtimeEnabled, cloudReady]);

  const refreshShopping = useEffectEvent(async signal => {
    const scope = captureScope();
    const before = dataRef.current;
    const revision = getRealtimeRevision();
    const stillCurrent = () => !signal.aborted && document.visibilityState === 'visible' &&
      navigator.onLine !== false && isCurrentScope(scope) && dataRef.current === before &&
      revision !== null && getRealtimeRevision() === revision && canReloadOutbox();
    if (before?.storageVersion !== 2 || before.householdId !== scope.hid || !stillCurrent()) return;

    try {
      if (!await shoppingNeedsRefresh(supabase, scope.hid, before.shopping, signal) || !stillCurrent()) return;

      // Shopping may reference other rows updated by the same transaction. Read
      // and validate the entire snapshot, without resetting UI or the channel.
      const contract = await fetchHouseholdStorageContract(supabase, scope.hid, [2], { signal });
      if (contract.status !== 'ready' || !stillCurrent()) return;

      const rows = await loadHouseholdPages(supabase, scope.hid, { storageVersion: 2, isCurrent: stillCurrent, signal });
      if (!rows || !stillCurrent()) return;

      const next = readStorageSnapshot(rows, scope.hid, 2);
      const confirmed = await fetchHouseholdStorageContract(supabase, scope.hid, [2], { signal });
      if (scope.membershipId && stillCurrent()) {
        const membership = await readMembershipInstance(supabase, scope.hid, scope.userId);
        if (!stillCurrent()) return;
        if (membership.status !== 'ready' || membership.membershipId !== scope.membershipId) {
          closePrivateAccess(scope, t(membership.status === 'unavailable' ? 'sync.cloud.accessUnconfirmed' : 'sync.cloud.membershipLost'));
          return;
        }
      }
      if (confirmed.status === 'ready' && stillCurrent()) commit(next, { replaceRows: rows });
    } catch {
      // Keep the last confirmed state on a failed background read. Another
      // foreground event or timer will retry; never clear drafts or rejoin here.
    }
  });

  useEffect(() => {
    if (!supabase || !cloudReady || !(mixedStorageEnabled || normalizedStorageEnabled)) return;
    let pending = null;
    async function check() {
      if (pending) return;
      const request = new AbortController();
      pending = request;
      const timeout = window.setTimeout(() => request.abort(), 10_000);
      try {
        await refreshShopping(request.signal);
      } finally {
        window.clearTimeout(timeout);
        pending = null;
      }
    }

    const timer = window.setInterval(check, SHOPPING_REFRESH_INTERVAL_MS);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [cloudReady, mixedStorageEnabled, normalizedStorageEnabled]);

  // A browser offline event may precede the channel status callback.
  // Returning online alone cannot confirm a fresh server snapshot.
  const gateBrowserOffline = useEffectEvent(() => {
    setRealtimeConfirmed(false);
    clearTimeout(gatedReconnectTimerRef.current);
    gatedReconnectTimerRef.current = null;
    gatedReconnectDeadlineRef.current = 0;
    if (!storageContractGateEnabled) return;
    if (readyRef.current || cloudLoading) {
      // A peer notification can already have closed the gate and started a
      // read. Remember that in-flight scope as well as an idle ready scope.
      gatedOfflineScopeRef.current = captureScope();
      readyRef.current = false;
      cacheKeyRef.current = null;
      setCloudReady(false);
      setMessage(t('sync.cloud.offlineGate'));
    }
  });

  const gateBrowserOnline = useEffectEvent(() => {
    if (!storageContractGateEnabled || navigator.onLine === false) return;
    const saved = gatedOfflineScopeRef.current;
    if (!saved) return;

    if (!isCurrentSession(saved.userId, saved.epoch) ||
        saved.hid !== hidRef.current || saved.loadEpoch !== loadEpochRef.current) {
      gatedOfflineScopeRef.current = null;
      return;
    }

    if (canReloadOutbox()) {
      // This synchronous call consumes the scope and advances the load epoch.
      // No queued work can run until the new storage verification succeeds.
      gatedOfflineScopeRef.current = null;
      void loadCloud(saved.hid, saved.userId, { preserveTab: true });
      return;
    }

    if (gatedReconnectDeadlineRef.current === 0) {
      gatedReconnectDeadlineRef.current = Date.now() + GATED_RECONNECT_WAIT_MS;
    }
    const remaining = gatedReconnectDeadlineRef.current - Date.now();
    if (remaining <= 0) {
      setMessage(t('sync.cloud.reloadHousehold'));
    } else if (gatedReconnectTimerRef.current === null) {
      // A write that lost its scope may release without issuing an outbox
      // wake. Retry this guard briefly without reopening writes or fetching.
      gatedReconnectTimerRef.current = setTimeout(() => {
        gatedReconnectTimerRef.current = null;
        gateBrowserOnline();
      }, Math.min(remaining, GATED_RECONNECT_RETRY_MS));
    }
  });

  useEffect(() => {
    if (!supabase) return undefined;
    const offline = () => gateBrowserOffline();
    const online = () => gateBrowserOnline();
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    return () => {
      clearTimeout(gatedReconnectTimerRef.current);
      gatedReconnectTimerRef.current = null;
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
    };
  }, []);

  useEffect(() => {
    if (supabase) gateBrowserOnline();
  }, [gatedReconnectVersion, reconnectVersion]);

  const reconnectOffline = useEffectEvent(() => {
    const scope = captureScope();

    if (
      navigator.onLine !== false &&
      isOfflineScope(scope) &&
      canReloadOutbox()
    ) {
      void loadCloud(scope.hid, scope.userId);
    }
  });

  useEffect(() => {
    if (!offlineReady) return;

    const reconnect = () => reconnectOffline();

    window.addEventListener('online', reconnect);

    return () => {
      window.removeEventListener('online', reconnect);
    };
  }, [offlineReady]);

  useEffect(() => {
    if (offlineReady) {
      reconnectOffline();
    }
  }, [offlineReady, reconnectVersion]);

  return {
    offlineReady,
    isOutboxScope,
    getOfflineRows,
    hidRef,
    loadEpochRef,
    readyRef,
    cloudReady,
    setCloudReady,
    realtimeConfirmed,
    privateMembershipId,
    cloudLoading,
    setCloudLoading,
    captureScope,
    isCurrentScope,
    removeRealtimeChannel,
    getRealtimeRevision,
    loadCloud
  };
}
