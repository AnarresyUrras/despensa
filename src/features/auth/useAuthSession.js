import { defaultTranslator } from '../../i18n/index.js';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { initialAuthCallback, markAuthCallbackHandled, supabase } from '../../services/supabaseClient.js';
import { clearFailedAuthCallback } from '../../services/authCallback.js';

export function useAuthSession({ setBusy, setMessage, onSessionReset, onSessionCleanup, t = defaultTranslator.t }) {
  const activeUserRef = useRef(null);
  const sessionEpochRef = useRef(0);
  const [session, setSession] = useState(null);
  const [checkingRecovery, setCheckingRecovery] = useState(initialAuthCallback === 'recovery');
  const [recoveryUserId, setRecoveryUserId] = useState(null);
  const accountAction = useRef(false);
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
  const reportInvalidLink = useEffectEvent(() => setMessage(t('auth.invalidLink')));

  // Track the active authenticated identity.
  useEffect(() => {
    if (!supabase) return;

    let active = true;
    let authEventReceived = false;

    function applySession(nextSession, event) {
      if (!active) return;

      const userId = nextSession?.user?.id ?? null;

      if (activeUserRef.current !== userId) {
        resetFromAuthEvent(userId);
        setRecoveryUserId(null);
      }
      if (event === 'PASSWORD_RECOVERY' && userId) {
        setRecoveryUserId(userId);
        setAuthMode('login');
      } else if (!userId) {
        setRecoveryUserId(null);
      }

      setSession(nextSession);
    }

    async function readInitialSession() {
      // The SDK validates the callback before returning a session. A URL hint
      // alone never authorizes a password update, nor does an old saved session.
      const callback = initialAuthCallback;
      try {
        const initialization = callback ? await supabase.auth.initialize() : null;
        const { data: { session }, error } = await supabase.auth.getSession();
        if (!active) return;
        const validRecovery = callback === 'recovery' && initialization?.error === null && !error && session?.user?.id;
        if (!authEventReceived) {
          applySession(session, validRecovery ? 'PASSWORD_RECOVERY' : undefined);
        } else if (validRecovery && activeUserRef.current === session.user.id) {
          // The SDK may deliver INITIAL_SESSION before PASSWORD_RECOVERY.
          setRecoveryUserId(session.user.id);
          setAuthMode('login');
        }
        if (callback === 'error' || (callback === 'recovery' && !validRecovery)) {
          clearFailedAuthCallback();
          reportInvalidLink();
        }
      } catch {
        if (active && callback) {
          clearFailedAuthCallback();
          reportInvalidLink();
        }
      } finally {
        if (active) {
          setCheckingRecovery(false);
          if (callback) markAuthCallbackHandled();
        }
      }
    }

    void readInitialSession();

    const { data: sub } = supabase.auth.onAuthStateChange(
      (event, nextSession) => {
        authEventReceived = true;
        applySession(nextSession, event);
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

    if (authMode === 'recoveryRequest') {
      try {
        const { error } = await supabase.auth.resetPasswordForEmail(email);
        if (sessionEpochRef.current === epoch) setMessage(t(error ? 'auth.recoveryRequestFailed' : 'auth.recoveryRequested'));
      } catch {
        if (sessionEpochRef.current === epoch) setMessage(t('auth.recoveryRequestFailed'));
      } finally {
        if (sessionEpochRef.current === epoch) setBusy(false);
      }
      return;
    }

    const fn = authMode === 'signup'
      ? supabase.auth.signUp({ email, password })
      : supabase.auth.signInWithPassword({ email, password });

    const { error } = await fn;

    if (sessionEpochRef.current !== epoch) return;
    setBusy(false);

    setMessage(
      error
        ? (authMode === 'signup' && error.message === 'Registration is currently by invitation.'
          ? t('auth.betaInviteRequired') : error.message)
        : t('auth.confirmation')
    );
  }

  const isRecovering = Boolean(recoveryUserId && session?.user?.id === recoveryUserId);

  async function completeRecovery(newPassword) {
    if (!isRecovering || accountAction.current || newPassword.length < 6) return;
    const userId = recoveryUserId;
    const epoch = sessionEpochRef.current;
    accountAction.current = true;
    setBusy(true);
    setMessage('');
    try {
      const { data, error } = await supabase.auth.updateUser({ password: newPassword });
      if (!isCurrentSession(userId, epoch)) return;
      if (error || data?.user?.id !== userId) {
        setMessage(t('auth.recoveryUpdateFailed'));
        return;
      }
      setRecoveryUserId(null);
      setMessage(t('auth.passwordUpdated'));
    } catch {
      if (isCurrentSession(userId, epoch)) setMessage(t('auth.recoveryUpdateFailed'));
    } finally {
      accountAction.current = false;
      if (isCurrentSession(userId, epoch)) setBusy(false);
    }
  }

  async function requestEmailChange(newEmail) {
    const userId = session?.user?.id;
    const epoch = sessionEpochRef.current;
    if (!userId || isRecovering || checkingRecovery || accountAction.current || !isCurrentSession(userId, epoch)) return false;
    accountAction.current = true;
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.updateUser({ email: newEmail });
      return isCurrentSession(userId, epoch) && !error && data?.user?.id === userId;
    } catch {
      return false;
    } finally {
      accountAction.current = false;
      if (isCurrentSession(userId, epoch)) setBusy(false);
    }
  }

  return {
    session: checkingRecovery || isRecovering ? null : session,
    checkingRecovery, isRecovering, completeRecovery, requestEmailChange,
    setSession, authMode, setAuthMode, email, setEmail, password, setPassword,
    activeUserRef, sessionEpochRef, sessionVersion, setSessionVersion, isCurrentSession, auth
  };
}
