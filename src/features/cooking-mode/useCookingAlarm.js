import { useCallback, useEffect, useRef, useState } from 'react';

// Audio must be unlocked during a user gesture, not when a deadline expires.
export function useCookingAlarm(ringing, enabled) {
  const context = useRef(null);
  const mounted = useRef(false);
  const [audioState, setAudioState] = useState('idle');
  const unlock = useCallback(() => {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) { setAudioState('unavailable'); return; }
      const audio = context.current ?? new Audio();
      context.current = audio;
      Promise.resolve(audio.resume()).then(() => {
        if (mounted.current && context.current === audio) setAudioState(audio.state === 'running' ? 'ready' : 'unavailable');
      }).catch(() => {
        if (mounted.current && context.current === audio) setAudioState('unavailable');
      });
    } catch { setAudioState('unavailable'); }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const audio = context.current;
      context.current = null;
      if (audio) Promise.resolve(audio.close()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!ringing || !enabled) return;
    function beep() {
      const audio = context.current;
      if (audio?.state === 'running') {
        try {
          const oscillator = audio.createOscillator();
          const gain = audio.createGain();
          oscillator.frequency.value = 880;
          gain.gain.value = 0.12;
          oscillator.connect(gain);
          gain.connect(audio.destination);
          oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
          oscillator.start();
          oscillator.stop(audio.currentTime + 0.25);
        } catch { /* The visual alarm remains available. */ }
      }
      try { navigator.vibrate?.(200); } catch { /* Optional device capability. */ }
    }
    beep();
    const interval = setInterval(beep, 1500);
    return () => {
      clearInterval(interval);
      try { navigator.vibrate?.(0); } catch { /* Optional device capability. */ }
    };
  }, [ringing, enabled, audioState]);

  return { unlock, audioState };
}
