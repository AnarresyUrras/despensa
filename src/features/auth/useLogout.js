import { defaultTranslator } from '../../i18n/index.js';
import { useRef } from 'react';
import { supabase } from '../../services/supabaseClient.js';

export function useLogout({ activeUserRef, sessionEpochRef, isCurrentSession, queueRef, fileActionRef, processingRef, hasPendingDrafts, hasDurablePending = async () => false, onSignedOut = async () => {}, resetSessionState, setSession, setBusy, setMessage, t = defaultTranslator.t }) {
  const logoutPendingRef = useRef(false);

  async function logout() {
    if (logoutPendingRef.current) return;
    if (fileActionRef.current || processingRef.current) {
      setMessage(t('auth.logout.wait'));
      return;
    }
    const userId = activeUserRef.current;
    const epoch = sessionEpochRef.current;
    const token = Symbol();
    logoutPendingRef.current = token;
    setBusy(true);
    try {
      let pending;
      do {
        pending = queueRef.current;
        await pending;
        if (!isCurrentSession(userId, epoch)) return;
      } while (pending !== queueRef.current);
      const durablePending = await hasDurablePending();

      if (!isCurrentSession(userId, epoch)) return;

      if (
        durablePending &&
        !confirm(
          t('auth.logout.unsynced')
        )
      ) return;

      const hasDrafts = hasPendingDrafts();
      if (hasDrafts && !confirm(t('auth.logout.discard'))) return;
      const { error } = await supabase.auth.signOut();
      if (!error) await onSignedOut();
      if (!isCurrentSession(userId, epoch)) return;
      if (error) throw error;
      resetSessionState(null);
      setSession(null);
    } catch (error) {
      if (isCurrentSession(userId, epoch)) setMessage(error.message || String(error));
    } finally {
      if (logoutPendingRef.current === token) {
        logoutPendingRef.current = false;
        setBusy(false);
      }
    }
  }

  return { logout, logoutPendingRef };
}
