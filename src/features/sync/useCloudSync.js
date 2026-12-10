import { useRef, useState } from 'react';
import { supabase } from '../../services/supabaseClient.js';
import { getHouseholdCacheKey, readCache } from '../../services/localCache.js';
import { loadHouseholdPages, waitForCloudSubscription } from '../../services/cloudPagination.js';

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
  CLIENT_ID
}) {
  const hidRef = useRef(null);
  const loadEpochRef = useRef(0);
  const channelRef = useRef(null);
  const cancelLoadSubscriptionRef = useRef(null);
  const readyRef = useRef(false);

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
    commit(normalize(next));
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
    if (changed) commit(next);
  }

  async function loadCloud(hid, userId) {
    if (!hid || !userId || activeUserRef.current !== userId) return;
    const epoch = sessionEpochRef.current;
    const loadEpoch = ++loadEpochRef.current;
    const isCurrentLoad = () => isCurrentSession(userId, epoch) && loadEpochRef.current === loadEpoch && hidRef.current === hid;
    cacheKeyRef.current = null;
    hidRef.current = hid;
    readyRef.current = false;
    removeRealtimeChannel();
    resetHouseholdUi();
    setCloudReady(false);
    setCloudLoading(true);
    setMessage('');
    const key = getHouseholdCacheKey(userId, hid);
    // Read-only fallback: never upload a cached snapshot or infer legacy ownership.
    const cached = readCache(key, normalize);
    commit(cached ?? emptyData());

    let revision = 0;
    let connected = false;
    try {
      const channel = supabase
        .channel('items-' + hid)
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'household_items', filter: `household_id=eq.${hid}`
        }, p => {
          if (!isCurrentLoad() || p.eventType === 'DELETE' || p.new?.household_id !== hid) return;
          if (!readyRef.current) {
            // Never replay potentially older payloads over a newer page snapshot.
            revision += 1;
          } else applyRemote(p.new);
        })
        .on('postgres_changes', {
          event: 'DELETE', schema: 'public', table: 'household_items'
        }, p => {
          if (!isCurrentLoad() || p.old?.household_id !== hid) return;
          if (!readyRef.current) revision += 1;
          else applyRemoteDelete(p.old);
        });
      channelRef.current = channel;
      const subscription = waitForCloudSubscription(channel, status => {
        if (!isCurrentLoad() || channelRef.current !== channel) return;
        if (status === 'SUBSCRIBED') {
          if (!connected) revision += 1;
          connected = true;
        } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
          connected = false;
          revision += 1;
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
        const rows = await loadHouseholdPages(supabase, hid, { isCurrent: () => isCurrentLoad() && connected });
        if (!isCurrentLoad()) return;
        if (!rows || !connected) throw new Error('Realtime-Verbindung unterbrochen.');
        if (revision !== initialRevision) continue;
        if (!rows.length && cached && Object.keys(KINDS).some(kind => kind !== 'categories' && cached[kind].length > 0)) {
          throw new Error('Der Cloud-Bestand ist unerwartet leer. Lokale Daten bleiben erhalten. Bitte Verbindung und Haushalt prüfen.');
        }

        let next;
        if (rows.length) {
          next = fromRows(rows);
        } else {
          // Only a successful, complete, unchanged empty scan may initialize or migrate.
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
            // A concurrent initialization must never overwrite already existing records.
            const { error: insError } = await supabase.from('household_items')
              .upsert(initialRows, { onConflict: 'household_id,id', ignoreDuplicates: true });
            if (!isCurrentLoad()) return;
            if (insError) throw new Error('Fehler bei der Datenübernahme: ' + insError.message);
          }
          if (!connected) throw new Error('Realtime-Verbindung unterbrochen.');
          const { error: legacyError } = await supabase.from('household_data')
            .upsert({ household_id: hid, data: { ...(od || {}), migrated: true } });
          if (!isCurrentLoad()) return;
          if (legacyError) throw legacyError;
          // Re-read after initial writes instead of assuming every insert won its race.
          continue;
        }

        if (!next.categories.length) {
          const { error: catError } = await supabase.from('household_items')
            .upsert(defaultCategories().map(c => ({ household_id: hid, id: c.id, kind: 'cat', data: c, client: CLIENT_ID })),
              { onConflict: 'household_id,id', ignoreDuplicates: true });
          if (!isCurrentLoad()) return;
          if (catError) throw new Error('Fehler beim Anlegen der Kategorien: ' + catError.message);
          continue;
        }
        if (!connected) throw new Error('Realtime-Verbindung unterbrochen.');
        if (revision !== initialRevision) continue;
        cacheKeyRef.current = key;
        commit(next);
        readyRef.current = true;
        setCloudReady(true);
        return;
      }
      throw new Error('Der Cloud-Bestand wurde während des Ladens geändert. Bitte erneut laden.');
    } catch (error) {
      if (!isCurrentLoad()) return;
      removeRealtimeChannel();
      readyRef.current = false;
      setCloudReady(false);
      setMessage('Fehler beim Laden: ' + (error.message || error));
    } finally {
      if (isCurrentLoad()) setCloudLoading(false);
    }
  }

  return {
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
    loadCloud
  };
}
