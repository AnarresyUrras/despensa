import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { supabase } from '../../services/supabaseClient.js';

export function useHousehold({ userId, sessionVersion, activeUserRef, sessionEpochRef, setBusy, setMessage, loadCloud, isHouseholdChangeBlocked }) {
  const membershipRequestRef = useRef(0);
  const [household, setHousehold] = useState(null);
  const [houseName, setHouseName] = useState('Unser Zuhause');
  const [joinCode, setJoinCode] = useState('');

  function isCurrentMembership(id, epoch) {
    return activeUserRef.current === id && sessionEpochRef.current === epoch;
  }

  const isCurrentMembershipEvent = useEffectEvent(isCurrentMembership);
  const loadMembershipCloud = useEffectEvent(loadCloud);

  // Load household membership for the active user.
  useEffect(() => {
    if (!supabase || !userId) return;

    const epoch = sessionEpochRef.current;
    const request = ++membershipRequestRef.current;
    let active = true;

    (async () => {
      try {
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
          setMessage(error.message);
          return;
        }

        if (mem?.households && mem.household_id === mem.households.id) {
          setHousehold(mem.households);
          await loadMembershipCloud(mem.household_id, userId);
        }
      } catch (error) {
        if (active && isCurrentMembershipEvent(userId, epoch) && request === membershipRequestRef.current) {
          setMessage('Fehler beim Laden: ' + (error.message || error));
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [userId, sessionVersion, sessionEpochRef, setMessage]);

  async function enterHousehold(fnName, args) {
    const epoch = sessionEpochRef.current;
    if (!userId || !isCurrentMembership(userId, epoch) || isHouseholdChangeBlocked()) return;
    const request = ++membershipRequestRef.current;
    const current = () => isCurrentMembership(userId, epoch) && request === membershipRequestRef.current;
    setBusy(true);
    try {
      const { data: hid, error } = await supabase.rpc(fnName, args);
      if (!current()) return;
      if (error) throw error;
      const { data: h, error: homeError } = await supabase.from('households').select('*').eq('id', hid).single();
      if (!current()) return;
      if (homeError) throw homeError;
      if (!h || h.id !== hid) throw new Error('Ungültiger Haushalt.');
      setHousehold(h);
      await loadCloud(hid, userId);
    } catch (error) {
      if (current()) setMessage(error.message || String(error));
    } finally {
      if (current()) setBusy(false);
    }
  }

  const createHome = () =>
    enterHousehold('create_household', { household_name: houseName });

  const joinHome = () =>
    enterHousehold('join_household', { invite_code: joinCode.trim().toUpperCase() });

  return { household, setHousehold, houseName, setHouseName, joinCode, setJoinCode, membershipRequestRef, createHome, joinHome };
}
