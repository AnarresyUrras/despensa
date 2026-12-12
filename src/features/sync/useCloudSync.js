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
import { loadHouseholdPages, waitForCloudSubscription } from '../../services/cloudPagination.js';
import { assertLegacyDomain, createDomainRefresh, readStableDomainSnapshot } from './versionedCloudSync.js';

export function useCloudSync({
  activeUserRef,
  sessionEpochRef,
  isCurrentSession,
  cacheKeyRef,
  dataRef,
  adjustmentReadRef,
  resetHouseholdUi,
  setMessage,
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
  canReloadOutbox = () => true,
  reconnectVersion = 0,
  versionedReadsEnabled = import.meta.env.VITE_DOMAIN_RECONCILIATION_ENABLED === 'true'
}) {
  const hidRef = useRef(null);
  const loadEpochRef = useRef(0);
  const channelRef = useRef(null);
  const cancelLoadSubscriptionRef = useRef(null);
  const readyRef = useRef(false);
  const offlineSnapshotRef = useRef(null);
  const versionedSnapshotRef = useRef(null);
  const knownVersionedScopeRef = useRef(null);
  const versionedCommitRef = useRef(null);
  const [versionedView, setVersionedView] = useState(null);
  const [offlineReady, setOfflineReady] = useState(false);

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
  // Staged v2 reads are not exposed through the legacy view or writable cache.
  function getVersionedSnapshot() {
    const saved = versionedSnapshotRef.current;
    const scope = captureScope();
    if (!saved || saved.userId !== scope.userId || saved.hid !== scope.hid ||
      saved.epoch !== scope.epoch || saved.loadEpoch !== scope.loadEpoch ||
      !isCurrentSession(scope.userId, scope.epoch)) return null;
    return structuredClone(saved.snapshot);
  }
  const realtimeRevisionRef = useRef(null);

  function getVersionedRevision(scope) {
    const known = knownVersionedScopeRef.current;
    if (!known || known.householdId !== scope?.hid || known.userId !== scope.userId ||
      known.epoch !== scope.epoch || !isCurrentSession(scope.userId, scope.epoch) ||
      hidRef.current !== scope.hid || loadEpochRef.current !== scope.loadEpoch) return null;
    return realtimeRevisionRef.current;
  }

  function commitVersionedSnapshot(scope, snapshot) {
    if (getVersionedRevision(scope) === null || snapshot?.domainVersion !== 2 || !Array.isArray(snapshot.rows)) return false;
    return versionedCommitRef.current?.(snapshot) === true;
  }

  function getRealtimeRevision() {
    return readyRef.current
      ? realtimeRevisionRef.current
      : null;
  }

  const [cloudReady, setCloudReady] = useState(false);
  const [cloudLoading, setCloudLoading] = useState(false);

  function captureScope() {
    return {
      userId: activeUserRef.current,
      hid: hidRef.current,
      epoch: sessionEpochRef.current,
      loadEpoch: loadEpochRef.current
    };
  }

  function isCurrentScope(scope) {
    return !supabase || (
      !!scope.userId && !!scope.hid && readyRef.current &&
      isCurrentSession(scope.userId, scope.epoch) &&
      hidRef.current === scope.hid && loadEpochRef.current === scope.loadEpoch
    );
  }

  function removeRealtimeChannel() {
    offlineSnapshotRef.current = null;
    versionedSnapshotRef.current = null;
    knownVersionedScopeRef.current = null;
    versionedCommitRef.current = null;
    setVersionedView(null);
    setOfflineReady(false);
    realtimeRevisionRef.current = null;
    cancelLoadSubscriptionRef.current?.();
    cancelLoadSubscriptionRef.current = null;
    const channel = channelRef.current;
    channelRef.current = null;
    if (channel) supabase?.removeChannel(channel);
  }

  function applyRemote(row) {
    if (!row || row.client === CLIENT_ID) return;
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

  async function loadCloud(hid, userId) {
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
            'Haushaltszugriff nicht mehr best\u00e4tigt.'
          );

          return;
        }
      } catch {
        if (isOfflineScope(previous)) {
          setMessage(
            'Cloud-Zugriff konnte nicht best\u00e4tigt werden. Lokale Vorg\u00e4nge bleiben gespeichert.'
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
    const knownV2 = knownVersionedScopeRef.current;
    removeRealtimeChannel();
    if (knownV2?.householdId === hid && knownV2?.userId === userId && knownV2?.epoch === epoch) {
      knownVersionedScopeRef.current = knownV2;
      setVersionedView({ householdId: hid, userId, snapshot: null });
    }
    resetHouseholdUi();
    setCloudReady(false);
    setCloudLoading(true);
    setMessage('');
    const key = getHouseholdCacheKey(userId, hid);
    // Read-only fallback: never upload a cached snapshot or infer legacy ownership.
    let cached = readCache(key, normalize);
    let offlineOwner = null;
    let offlineSnapshot = null;

    if (offlineSnapshotsEnabled) {
      try {
        offlineOwner = createOutboxScope(
          import.meta.env.VITE_SUPABASE_URL,
          userId,
          hid
        );

        const snapshot = await readOfflineSnapshot(
          offlineOwner
        );

        offlineSnapshot = snapshot;

        if (!isCurrentLoad()) return;

        if (snapshot) {
          cached = fromRows(snapshot.rows);
        }
      } catch {
        // Fall back to the existing isolated read-only cache.
      }
    }

    if (!isCurrentLoad()) return;

    // Do not establish readiness or a writable cache scope
    // using historical data alone.
    // The opt-in versioned path must not display or queue against a legacy
    // cache before verifying the current server version.
    commit(versionedReadsEnabled ? emptyData() : cached ?? emptyData());

    if (
      offlineSnapshotsEnabled &&
      navigator.onLine === false
    ) {
      if (offlineSnapshot && !versionedReadsEnabled) {
        offlineSnapshotRef.current = {
          ...captureScope(),
          rows: structuredClone(
            offlineSnapshot.rows
          )
        };

        setOfflineReady(true);

        setMessage(
          'Offline-Modus. \u00c4nderungen werden lokal gespeichert.'
        );
      } else {
        setMessage(
          'Keine vollst\u00e4ndige Offline-Kopie vorhanden.'
        );
      }

      setCloudLoading(false);
      return;
    }

    let revision = 0;
    let connected = false;
    let initialLoadComplete = false;
    let channel;
    const currentConnected = () => isCurrentLoad() && connected && channelRef.current === channel;
    const domainScope = versionedReadsEnabled
      ? { projectScope: import.meta.env.VITE_SUPABASE_URL, userId, householdId: hid }
      : null;

    function blockVersionedWrites() {
      versionedSnapshotRef.current = null;
      setVersionedView(previous => previous ? { ...previous, snapshot: null } : null);
      cacheKeyRef.current = null;
      readyRef.current = false;
      setCloudReady(false);
    }

    function stageV2(snapshot) {
      blockVersionedWrites();
      // Do not feed converted records into legacy stock/meal selectors.
      commit(emptyData());
      versionedSnapshotRef.current = { ...captureScope(), snapshot: structuredClone(snapshot) };
      const observedAt = Date.now();
      const day = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(observedAt);
      knownVersionedScopeRef.current = { householdId: hid, userId, epoch };
      setVersionedView({ householdId: hid, userId, snapshot: structuredClone(snapshot), day, observedAt });
      setMessage('Haushalt verwendet das neue Bestandsmodell.');
    }

    versionedCommitRef.current = snapshot => {
      if (!currentConnected()) return false;
      stageV2(snapshot);
      return true;
    };

    const refreshVersioned = createDomainRefresh({
      isCurrent: currentConnected,
      getRevision: () => revision,
      read: () => readStableDomainSnapshot(supabase, domainScope, { isCurrent: currentConnected }),
      publish: snapshot => {
        if (snapshot.domainVersion === 2) {
          stageV2(snapshot);
          return;
        }
        // Never initialize from a Realtime refresh; only the startup path may do that.
        if (!snapshot.rows.length || !snapshot.rows.some(row => row.kind === 'cat')) {
          blockVersionedWrites();
          setMessage('Cloud-Bestand unvollständig. Bitte Haushalt erneut laden.');
          return;
        }
        knownVersionedScopeRef.current = null;
        setVersionedView(null);
        cacheKeyRef.current = key;
        commit(fromRows(snapshot.rows), { replaceRows: snapshot.rows });
        readyRef.current = true;
        setCloudReady(true);
      },
      fail: () => {
        blockVersionedWrites();
        setMessage('Bestandsversion konnte nicht bestätigt werden. Bitte Haushalt erneut laden.');
      }
    });

    function invalidateVersionedRead() {
      versionedSnapshotRef.current = null;
      setVersionedView(previous => previous ? { ...previous, snapshot: null } : null);
      if (initialLoadComplete && connected) void refreshVersioned();
    }

    function advanceRevision() {
      revision += 1;
      realtimeRevisionRef.current = connected
        ? revision
        : null;
    }
    try {
      channel = supabase
        .channel('items-' + hid)
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'household_items', filter: `household_id=eq.${hid}`
        }, p => {
          if (!isCurrentLoad() || channelRef.current !== channel || p.eventType === 'DELETE' || p.new?.household_id !== hid) return;
          advanceRevision();

          if (versionedReadsEnabled) {
            if (adjustmentReadRef.current?.ids.has(p.new.id)) adjustmentReadRef.current.changed = true;
            if (['product', 'stock_batch', 'recipe', 'cooked_batch'].includes(p.new.kind)) {
              blockVersionedWrites();
              knownVersionedScopeRef.current = { householdId: hid, userId, epoch };
              setVersionedView({ householdId: hid, userId, snapshot: null });
            }
            invalidateVersionedRead();
          } else if (readyRef.current) {
            applyRemote(p.new);
          }
        })
        .on('postgres_changes', {
          event: 'DELETE', schema: 'public', table: 'household_items'
        }, p => {
          if (!isCurrentLoad() || channelRef.current !== channel || p.old?.household_id !== hid) return;
          advanceRevision();

          if (versionedReadsEnabled) {
            if (adjustmentReadRef.current?.ids.has(p.old.id)) adjustmentReadRef.current.changed = true;
            invalidateVersionedRead();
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

          if (reconnected) {
            advanceRevision();
            if (versionedReadsEnabled) invalidateVersionedRead();
          }
        } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
          connected = false;
          advanceRevision();
          if (versionedReadsEnabled) blockVersionedWrites();
        }
      });
      cancelLoadSubscriptionRef.current = subscription.cancel;
      await subscription.ready;
      if (!isCurrentLoad()) return;

      // A change during pagination invalidates the entire scan. Re-read from the
      // start rather than merging stale pages or guessing the order of events.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!connected) throw new Error('Realtime-Verbindung unterbrochen.');
        const initialRevision = revision;
        const observedAt = Date.now();
        const snapshot = versionedReadsEnabled
          ? await readStableDomainSnapshot(supabase, domainScope, { isCurrent: currentConnected })
          : { domainVersion: 1, rows: await loadHouseholdPages(supabase, hid, { isCurrent: currentConnected }) };
        const rows = snapshot?.rows;
        if (!isCurrentLoad()) return;
        if (!rows || !connected) throw new Error('Realtime-Verbindung unterbrochen.');
        if (revision !== initialRevision) continue;
        if (snapshot.domainVersion === 2) {
          stageV2(snapshot);
          initialLoadComplete = true;
          return;
        }
        if (!rows.length && cached && Object.keys(KINDS).some(kind => kind !== 'categories' && cached[kind].length > 0)) {
          throw new Error('Der Cloud-Bestand ist unerwartet leer. Lokale Daten bleiben erhalten. Bitte Verbindung und Haushalt prüfen.');
        }

        let next;
        if (rows.length) {
          next = fromRows(rows);
        } else {
          // Only a successful, complete, unchanged empty scan may initialize or migrate.
          if (versionedReadsEnabled) await assertLegacyDomain(supabase, domainScope, currentConnected);
          if (!currentConnected()) return;
          if (revision !== initialRevision) continue;
          const { data: old, error: oldError } = await supabase.from('household_data')
            .select('data').eq('household_id', hid).maybeSingle();
          if (!isCurrentLoad()) return;
          if (oldError) throw oldError;
          if (!connected) throw new Error('Realtime-Verbindung unterbrochen.');
          if (revision !== initialRevision) continue;
          const od = old?.data && Object.keys(old.data).length ? old.data : null;
          next = od?.migrated ? normalize({}) : od ? normalize(od) : emptyData();
          const initialRows = toRows(next, hid);
          if (initialRows.length) {
            if (versionedReadsEnabled) await assertLegacyDomain(supabase, domainScope, currentConnected);
            if (!currentConnected()) return;
            if (revision !== initialRevision) continue;
            // A concurrent initialization must never overwrite already existing records.
            const { error: insError } = await supabase.from('household_items')
              .upsert(initialRows, { onConflict: 'household_id,id', ignoreDuplicates: true });
            if (!isCurrentLoad()) return;
            if (insError) throw new Error('Fehler bei der Datenübernahme: ' + insError.message);
          }
          if (!connected) throw new Error('Realtime-Verbindung unterbrochen.');
          if (versionedReadsEnabled) await assertLegacyDomain(supabase, domainScope, currentConnected);
          if (!currentConnected()) return;
          const { error: legacyError } = await supabase.from('household_data')
            .upsert({ household_id: hid, data: { ...(od || {}), migrated: true } });
          if (!isCurrentLoad()) return;
          if (legacyError) throw legacyError;
          // Re-read after initial writes instead of assuming every insert won its race.
          continue;
        }

        if (!next.categories.length) {
          if (versionedReadsEnabled) await assertLegacyDomain(supabase, domainScope, currentConnected);
          if (!currentConnected()) return;
          if (revision !== initialRevision) continue;
          const { error: catError } = await supabase.from('household_items')
            .upsert(defaultCategories().map(c => ({ household_id: hid, id: c.id, kind: 'cat', data: c, client: CLIENT_ID })),
              { onConflict: 'household_id,id', ignoreDuplicates: true });
          if (!isCurrentLoad()) return;
          if (catError) throw new Error('Fehler beim Anlegen der Kategorien: ' + catError.message);
          continue;
        }
        if (!connected) throw new Error('Realtime-Verbindung unterbrochen.');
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
                'Offline-Kopie konnte nicht gespeichert werden.'
              );
            }
          }

          if (!isCurrentLoad()) return;

          if (!connected) {
            throw new Error('Realtime-Verbindung unterbrochen.');
          }

          if (revision !== initialRevision) continue;
        }

        if (versionedReadsEnabled) await assertLegacyDomain(supabase, domainScope, currentConnected);
        if (!currentConnected()) return;
        if (revision !== initialRevision) continue;
        knownVersionedScopeRef.current = null;
        setVersionedView(null);
        cacheKeyRef.current = key;
        commit(next, {
          replaceRows: rows
        });
        readyRef.current = true;
        setCloudReady(true);
        initialLoadComplete = true;
        return;
      }
      throw new Error('Der Cloud-Bestand wurde während des Ladens geändert. Bitte erneut laden.');
    } catch (error) {
      if (!isCurrentLoad()) return;
      const knownV2 = knownVersionedScopeRef.current;
      removeRealtimeChannel();
      if (knownV2?.householdId === hid && knownV2?.userId === userId && knownV2?.epoch === epoch) {
        knownVersionedScopeRef.current = knownV2;
        setVersionedView({ householdId: hid, userId, snapshot: null });
      }
      readyRef.current = false;
      setCloudReady(false);
      setMessage('Fehler beim Laden: ' + (error.message || error));
    } finally {
      if (isCurrentLoad()) setCloudLoading(false);
    }
  }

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
    getVersionedSnapshot,
    getVersionedRevision,
    commitVersionedSnapshot,
    versionedView,
    hidRef,
    loadEpochRef,
    readyRef,
    cloudReady,
    setCloudReady,
    cloudLoading,
    setCloudLoading,
    captureScope,
    isCurrentScope,
    removeRealtimeChannel,
    getRealtimeRevision,
    loadCloud
  };
}
