import { defaultTranslator } from '../../i18n/index.js';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { supabase } from '../../services/supabaseClient.js';
import {
  rememberKnownHousehold,
  readKnownHousehold,
  forgetKnownHousehold
} from '../../services/outbox/knownHousehold.js';

const PROJECT_URL = import.meta.env.VITE_SUPABASE_URL;

export function canCreateNormalizedHouseholds({
  optedIn = false, outboxEnabled = false, mixedStorageEnabled = false, normalizedStorageEnabled = false
} = {}) {
  return optedIn === true && outboxEnabled === true &&
    (mixedStorageEnabled === true || normalizedStorageEnabled === true);
}

export function useHousehold({ userId, sessionVersion, activeUserRef, sessionEpochRef, setBusy, setMessage, loadCloud, isHouseholdChangeBlocked, offlineSnapshotsEnabled = false, createHomesInV2 = false, t = defaultTranslator.t }) {
  const membershipRequestRef = useRef(0);
  const [household, setHousehold] = useState(null);
  const [houseNameDraft, setHouseName] = useState(null);
  const houseName = houseNameDraft ?? t('onboarding.setup.defaultHousehold');
  const [joinCode, setJoinCode] = useState('');
  const [membershipResult, setMembershipResult] = useState(null);
  const [membershipLookupVersion, setMembershipLookupVersion] = useState(0);
  const [entry, setEntry] = useState(null);
  const membershipScope = JSON.stringify([userId, sessionVersion, membershipLookupVersion]);
  const membershipStatus = membershipResult?.scope === membershipScope ? membershipResult.status : 'checking';
  const householdEntry = entry && entry.userId === userId && entry.sessionVersion === sessionVersion &&
    entry.householdId === household?.id ? entry.kind : null;

  function isCurrentMembership(id, epoch) {
    return activeUserRef.current === id && sessionEpochRef.current === epoch;
  }

  const isCurrentMembershipEvent = useEffectEvent(isCurrentMembership);
  const loadMembershipCloud = useEffectEvent(loadCloud);
  const translateMembershipNotice = useEffectEvent((key, params) => t(key, params));

  // Load household membership for the active user.
  useEffect(() => {
    if (!supabase || !userId) return;

    const epoch = sessionEpochRef.current;
    const request = ++membershipRequestRef.current;
    let active = true;
    const publishStatus = status => setMembershipResult({ scope: membershipScope, status });

    (async () => {
      try {
        if (
          offlineSnapshotsEnabled &&
          navigator.onLine === false
        ) {
          const known = readKnownHousehold(
            PROJECT_URL,
            userId
          );

          if (
            !active ||
            !isCurrentMembershipEvent(userId, epoch) ||
            request !== membershipRequestRef.current
          ) {
            return;
          }

          if (known) {
            publishStatus('member');
            setHousehold(known);
            await loadMembershipCloud(
              known.id,
              userId
            );
          } else {
            publishStatus('unavailable');
            setMessage(
              translateMembershipNotice('household.offlineUnavailable')
            );
          }

          return;
        }

        if (navigator.onLine === false) {
          publishStatus('unavailable');
          setMessage(translateMembershipNotice('household.offlineUnavailable'));
          return;
        }

        const { data: mem, error } = await supabase
          .from('household_members')
          .select('household_id, households(id,name,join_code)')
          .eq('user_id', userId)
          .limit(1)
          .maybeSingle();

        if (!active || !isCurrentMembershipEvent(userId, epoch) || request !== membershipRequestRef.current) {
          return;
        }

        if (error) {
          publishStatus('unavailable');
          setMessage(error.message);
          return;
        }

        if (mem?.households && mem.household_id === mem.households.id) {
          publishStatus('member');
          if (offlineSnapshotsEnabled) {
            rememberKnownHousehold(
              PROJECT_URL,
              userId,
              mem.households
            );
          }

          setHousehold(mem.households);
          await loadMembershipCloud(mem.household_id, userId);
        } else if (mem) {
          publishStatus('unavailable');
        } else {
          if (offlineSnapshotsEnabled) forgetKnownHousehold(PROJECT_URL, userId);
          publishStatus('none');
        }
      } catch (error) {
        if (active && isCurrentMembershipEvent(userId, epoch) && request === membershipRequestRef.current) {
          publishStatus('unavailable');
          setMessage(translateMembershipNotice('household.loadError', { reason: String(error.message || error) }));
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [userId, sessionVersion, sessionEpochRef, setMessage, offlineSnapshotsEnabled, membershipScope]);

  async function enterHousehold(fnName, args) {
    const epoch = sessionEpochRef.current;
    if (!userId || membershipStatus !== 'none' || !isCurrentMembership(userId, epoch) || isHouseholdChangeBlocked()) return;
    if (navigator.onLine === false) {
      setMessage(t('household.offlineUnavailable'));
      return;
    }
    const request = ++membershipRequestRef.current;
    const current = () => isCurrentMembership(userId, epoch) && request === membershipRequestRef.current;
    setBusy(true);
    let rpcRejected = false;
    try {
      const { data: hid, error } = await supabase.rpc(fnName, args);
      if (!current()) return;
      if (error) {
        // The create/join functions use explicit PostgreSQL exceptions
        // for validation errors. A transport or gateway error is ambiguous.
        rpcRejected = error.code === 'P0001';
        throw error;
      }
      // A successful RPC can create membership even if the following read
      // fails. Remember the entry for a later verified membership lookup.
      if (typeof hid === 'string' && hid) {
        setEntry({ userId, sessionVersion, householdId: hid, kind: fnName === 'join_household' ? 'joined' : 'created' });
      }
      const { data: h, error: homeError } = await supabase.from('households').select('*').eq('id', hid).single();
      if (!current()) return;
      if (homeError) throw homeError;
      if (!h || h.id !== hid) throw new Error(t('household.invalid'));
      if (offlineSnapshotsEnabled) {
        rememberKnownHousehold(
          PROJECT_URL,
          userId,
          h
        );
      }

      setMembershipResult({ scope: membershipScope, status: 'member' });
      setHousehold(h);
      await loadCloud(hid, userId);
    } catch (error) {
      if (current()) {
        // Do not offer another create/join if the RPC outcome is uncertain.
        // An explicitly rejected RPC retains its existing form and draft.
        if (!rpcRejected) setMembershipResult({ scope: membershipScope, status: 'unavailable' });
        const invalidInvite = rpcRejected && fnName === 'join_household' && error.message === 'Código de invitación no válido';
        setMessage(invalidInvite ? t('household.setup.invalidInvite') : error.message || String(error));
      }
    } finally {
      if (current()) setBusy(false);
    }
  }

  const createHome = () =>
    enterHousehold(createHomesInV2 ? 'create_normalized_household' : 'create_household', { household_name: houseName });

  const joinHome = () =>
    enterHousehold('join_household', { invite_code: joinCode.trim().toUpperCase() });

  const retryMembership = () => {
    if (membershipStatus !== 'unavailable' || isHouseholdChangeBlocked()) return;
    setMessage('');
    setMembershipLookupVersion(version => version + 1);
  };

  return { household, setHousehold, houseName, setHouseName, joinCode, setJoinCode,
    membershipRequestRef, createHome, joinHome, membershipStatus, householdEntry, retryMembership };
}
