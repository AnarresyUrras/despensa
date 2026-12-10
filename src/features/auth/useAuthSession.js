import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { supabase } from '../../services/supabaseClient.js';

export function useAuthSession({ setBusy, setMessage, onSessionReset, onSessionCleanup }) {
  const activeUserRef = useRef(null);
  const sessionEpochRef = useRef(0);
  const [session, setSession] = useState(null);
  const [authMode, setAuthMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sessionVersion, setSessionVersion] = useState(0);

  function isCurrentSession(userId, epoch) {
    return activeUserRef.current === userId && sessionEpochRef.current === epoch;
  }

  // Keep the subscription mounted for the component lifetime, without
  // capturing stale coordination callbacks or resubscribing on each render.
  const resetFromAuthEvent = useEffectEvent(onSessionReset);
  const cleanupFromAuthEffect = useEffectEvent(onSessionCleanup);

  // Track the active authenticated identity.
  useEffect(() => {
    if (!supabase) return;

    let active = true;
    let authEventReceived = false;

    function applySession(nextSession) {
      if (!active) return;

      const userId = nextSession?.user?.id ?? null;

      if (activeUserRef.current !== userId) {
        resetFromAuthEvent(userId);
      }

      setSession(nextSession);
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!authEventReceived) {
        applySession(session);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        authEventReceived = true;
        applySession(nextSession);
      }
    );

    return () => {
      active = false;
      cleanupFromAuthEffect();

      sub.subscription.unsubscribe();
    };
  }, []);

  // Login and registration.
  async function auth() {
    const epoch = sessionEpochRef.current;
    setBusy(true);
    setMessage('');

    const fn = authMode === 'signup'
      ? supabase.auth.signUp({ email, password })
      : supabase.auth.signInWithPassword({ email, password });

    const { error } = await fn;

    if (sessionEpochRef.current !== epoch) return;
    setBusy(false);

    setMessage(
      error
        ? error.message
        : 'Konto verarbeitet. Bei einer Registrierung bitte das E-Mail-Postfach prüfen, falls Supabase eine Bestätigung verlangt.'
    );
  }

  return {
    session, setSession, authMode, setAuthMode, email, setEmail, password, setPassword,
    activeUserRef, sessionEpochRef, sessionVersion, setSessionVersion, isCurrentSession, auth
  };
}
