import { useAppLocale } from '../../i18n/appLocale.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Timer, Plus, Play, Pause, RotateCcw, Trash2 } from 'lucide-react';
import { readCookingDraft, restoreCookingTimers, updateCookingDraft } from './cookingDraftStore.js';
import { useCookingAlarm } from './useCookingAlarm.js';
import { Button } from '../../components/ui/Button.jsx';

export function remainingTime(timer, now) {
  return Math.max(0, timer.deadline === null ? timer.remaining : timer.deadline - now);
}

function formatTime(ms, formats, t) {
  const seconds = Math.ceil(ms / 1000);
  return t('recipes.timer.clock', {
    minutes: formats.formatNumber(Math.floor(seconds / 60), { useGrouping: false }),
    seconds: new Intl.NumberFormat(formats.locale, { useGrouping: false, minimumIntegerDigits: 2 }).format(seconds % 60)
  });
}

export function CookingTimers({ t: translator, formats: formatters, persistence } = {}) {
  const { t, formats } = useAppLocale(translator, formatters);
  const {scope, id: draftId} = persistence ?? {};
  const [restored] = useState(() => restoreCookingTimers(readCookingDraft(scope, draftId)?.timerState));
  const [timers, setTimers] = useState(restored.timers);
  const [expanded, setExpanded] = useState(false);
  const timerName = timer => timer.name || t('recipes.timer.defaultName', { index: formats.formatNumber(timer.id, { useGrouping: false }) });
  const [name, setName] = useState('');
  const [minutes, setMinutes] = useState('5');
  const [now, setNow] = useState(() => Date.now());
  const nextId = useRef(Math.max(0, ...restored.timers.map(timer => timer.id)));
  const [soundEnabled, setSoundEnabled] = useState(restored.soundEnabled);
  const [dismissed, setDismissed] = useState(restored.dismissed);
  // Persist mutations, not every countdown tick. The wall-clock deadline is
  // authoritative even if the OS freezes the page or discards the process.
  useLayoutEffect(() => {
    if (scope && draftId) updateCookingDraft(scope, draftId, { timerState: { timers, dismissed, soundEnabled } });
  }, [scope, draftId, timers, dismissed, soundEnabled]);
  const running = timers.some(timer => timer.deadline !== null && remainingTime(timer, now) > 0);

  useEffect(() => {
    if (!running) return;
    const refresh = () => setNow(Date.now());
    const interval = setInterval(refresh, 250);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [running]);

  function addTimer(event) {
    event.preventDefault();
    const duration = Number(minutes) * 60000;
    if (!Number.isFinite(duration) || duration < 60000 || duration > 1440 * 60000) return;
    const id = ++nextId.current;
    setTimers(previous => [...previous, { id, name: name.trim(), duration, remaining: duration, deadline: null }]);
    setName('');
    update(id, 'start');
    setExpanded(false);
  }

  function update(id, action) {
    if (action === 'start' && soundEnabled) unlock();
    if (action === 'reset') setDismissed(previous => previous.filter(item => item !== id));
    const timestamp = Date.now();
    setNow(timestamp);
    setTimers(previous => previous.map(timer => {
      if (timer.id !== id) return timer;
      const remaining = remainingTime(timer, timestamp);
      if (action === 'reset') return { ...timer, remaining: timer.duration, deadline: null };
      if (action === 'pause') return { ...timer, remaining, deadline: null };
      return remaining > 0 ? { ...timer, deadline: timestamp + remaining } : timer;
    }));
  }

  const finished = timers.filter(timer => remainingTime(timer, now) === 0);
  const ringing = finished.filter(timer => !dismissed.includes(timer.id));
  const { unlock, audioState } = useCookingAlarm(ringing.length > 0, soundEnabled);
  // A reloaded document cannot reuse its former AudioContext. Resume sound
  // on the next genuine in-page interaction; visual expiry does not depend on it.
  const needsAlarm = running || ringing.length > 0;
  useEffect(() => {
    if (!needsAlarm || !soundEnabled) return;
    const resumeSound = event => { if (event.isTrusted) unlock(); };
    document.addEventListener('pointerdown', resumeSound);
    document.addEventListener('keydown', resumeSound);
    return () => {
      document.removeEventListener('pointerdown', resumeSound);
      document.removeEventListener('keydown', resumeSound);
    };
  }, [needsAlarm, soundEnabled, unlock]);
  return <section className="cooking-mode-timers" aria-label={t('recipes.timer.label')}>
    <div className="cooking-mode-timer-bar">
      <Button variant="secondary" className="cooking-mode-timer-toggle" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        <Timer size={20} aria-hidden="true"/>
        <span>{t('recipes.timer.toggle')}</span>
        <Plus size={18} aria-hidden="true"/>
      </Button>
    </div>
    <div role="status" className="cooking-mode-timer-status">{finished.length > 0 && t('recipes.timer.finished', { names: finished.map(timerName).join(', ') })}</div>
    {ringing.length > 0 && <Button variant="secondary" onClick={() => setDismissed(previous => [...previous, ...ringing.map(timer => timer.id)])}>{t('recipes.timer.stop')}</Button>}
    {expanded && <div className="cooking-mode-timer-panel">
      <label><input type="checkbox" checked={soundEnabled} onChange={event => {
        const enabled = event.target.checked;
        if (enabled) unlock();
        setSoundEnabled(enabled);
      }}/> {t('recipes.timer.sound')}</label>
      {soundEnabled && audioState === 'unavailable' && <small>{t('recipes.timer.noSound')}</small>}
      <form className="cooking-mode-timer-form" onSubmit={addTimer}>
        <label>{t('recipes.timer.name')}<input value={name} onChange={event => setName(event.target.value)} maxLength={80}/></label>
        <label>{t('recipes.timer.minutes')}<input type="number" min="1" max="1440" step="1" required value={minutes} onChange={event => setMinutes(event.target.value)}/></label>
        <Button type="submit">{t('recipes.timer.add')}</Button>
      </form>
    </div>}
    {timers.length > 0 && <div className="cooking-mode-timer-list">
      {timers.map(timer => {
        const remaining = remainingTime(timer, now);
        const isRunning = timer.deadline !== null && remaining > 0;
        return <div key={timer.id} className="cooking-mode-timer-card" role="group" aria-label={timerName(timer)}>
          <strong>{timerName(timer)}</strong><span role="timer">{formatTime(remaining, formats, t)}</span>
          <div className="cooking-mode-timer-actions">
            <Button variant="secondary" aria-label={isRunning ? t('recipes.timer.pause', { name: timerName(timer) }) : t('recipes.timer.start', { name: timerName(timer) })} disabled={remaining === 0} onClick={() => update(timer.id, isRunning ? 'pause' : 'start')}>
              {isRunning ? <Pause size={20} aria-hidden="true"/> : <Play size={20} aria-hidden="true"/>}
            </Button>
            <Button variant="secondary" aria-label={t('recipes.timer.reset', { name: timerName(timer) })} onClick={() => update(timer.id, 'reset')}><RotateCcw size={20} aria-hidden="true"/></Button>
            <Button variant="secondary" aria-label={t('recipes.timer.remove', { name: timerName(timer) })} onClick={() => setTimers(previous => previous.filter(item => item.id !== timer.id))}><Trash2 size={20} aria-hidden="true"/></Button>
          </div>
        </div>;
      })}
    </div>}
  </section>;
}
