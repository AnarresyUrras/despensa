import { useRef } from 'react';
import { supabase } from '../../services/supabaseClient.js';

export function useLogout({ activeUserRef, sessionEpochRef, isCurrentSession, queueRef, fileActionRef, processingRef, hasPendingDrafts, hasDurablePending = async () => false, resetSessionState, setSession, setBusy, setMessage }) {
  const logoutPendingRef = useRef(false);

  async function logout() {
    if (logoutPendingRef.current) return;
    if (fileActionRef.current || processingRef.current) {
      setMessage('Bitte warten, bis der aktuelle Vorgang beendet ist.');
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
          'Nicht synchronisierte Vorg\u00e4nge bleiben in diesem Browser gespeichert. Jetzt abmelden?'
        )
      ) return;

      const hasDrafts = hasPendingDrafts();
      if (hasDrafts && !confirm('Nicht bestätigte Eingaben gehen beim Abmelden verloren. Trotzdem abmelden?')) return;
      const { error } = await supabase.auth.signOut();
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
