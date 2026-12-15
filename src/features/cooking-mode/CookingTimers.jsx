import { useEffect, useRef, useState } from 'react';
import { Timer, Plus, Play, Pause, RotateCcw, Trash2 } from 'lucide-react';
import { useCookingAlarm } from './useCookingAlarm.js';
import { Button } from '../../components/ui/Button.jsx';

export function remainingTime(timer, now) {
  return Math.max(0, timer.deadline === null ? timer.remaining : timer.deadline - now);
}

function formatTime(ms) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function CookingTimers() {
  const [timers, setTimers] = useState([]);
  const [expanded, setExpanded] = useState(false);
  const [compactPausedId, setCompactPausedId] = useState(null);
  const [name, setName] = useState('');
  const [minutes, setMinutes] = useState('5');
  const [now, setNow] = useState(() => Date.now());
  const nextId = useRef(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [dismissed, setDismissed] = useState([]);
  const running = timers.some(timer => timer.deadline !== null && remainingTime(timer, now) > 0);

  useEffect(() => {
    if (!running) return;
    const refresh = () => setNow(Date.now());
    const interval = setInterval(refresh, 250);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [running]);

  function addTimer(event) {
    event.preventDefault();
    const duration = Number(minutes) * 60000;
    if (!Number.isFinite(duration) || duration < 60000 || duration > 1440 * 60000) return;
    const id = ++nextId.current;
    setTimers(previous => [...previous, { id, name: name.trim() || `Timer ${id}`, duration, remaining: duration, deadline: null }]);
    setName('');
    setCompactPausedId(null);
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
  const unfinished = timers.filter(timer => remainingTime(timer, now) > 0);
  const active = unfinished.filter(timer => timer.deadline !== null);
  const nextActive = active.reduce((next, timer) =>
    !next || timer.deadline < next.deadline ? timer : next, null);
  // Keep the paused compact timer selected so Play resumes that same timer.
  const compactTimer = unfinished.find(timer => timer.id === compactPausedId && timer.deadline === null)
    ?? nextActive ?? unfinished[0];
  const compactRunning = compactTimer?.deadline != null;
  const compactAction = compactRunning ? 'Pause' : 'Start';

  function toggleCompactTimer() {
    if (!compactTimer) return;
    setCompactPausedId(compactRunning ? compactTimer.id : null);
    update(compactTimer.id, compactRunning ? 'pause' : 'start');
  }

  return <section className="cooking-mode-timers" aria-label="Kochtimer">
    <div className="cooking-mode-timer-bar">
      <Button variant="secondary" className="cooking-mode-timer-toggle" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        <Timer size={20} aria-hidden="true"/>
        <span className="cooking-mode-timer-summary">
          <span>Timer{compactTimer ? ` · ${formatTime(remainingTime(compactTimer, now))}` : ''}</span>
          {compactTimer && unfinished.length > 1 && <small>{compactTimer.name}</small>}
        </span>
        <Plus size={18} aria-hidden="true"/>
      </Button>
      {!expanded && compactTimer && <Button variant="secondary" className="cooking-mode-timer-quick"
        aria-label={`${compactTimer.name}: ${compactAction}`} title={`${compactTimer.name}: ${compactAction}`}
        onClick={toggleCompactTimer}>
        {compactRunning ? <Pause size={20} aria-hidden="true"/> : <Play size={20} aria-hidden="true"/>}
      </Button>}
    </div>
    <div role="status" className="cooking-mode-timer-status">{finished.length > 0 && `${finished.map(timer => timer.name).join(', ')}: Zeit abgelaufen!`}</div>
    {ringing.length > 0 && <Button variant="secondary" onClick={() => setDismissed(previous => [...previous, ...ringing.map(timer => timer.id)])}>Stopp</Button>}
    {expanded && <div className="cooking-mode-timer-panel">
      <label><input type="checkbox" checked={soundEnabled} onChange={event => {
        const enabled = event.target.checked;
        if (enabled) unlock();
        setSoundEnabled(enabled);
      }}/> Alarmton und Vibration</label>
      {soundEnabled && audioState === 'unavailable' && <small>Alarmton nicht verfügbar. Bitte auf den sichtbaren Timer achten.</small>}
      <form className="cooking-mode-timer-form" onSubmit={addTimer}>
        <label>Name<input value={name} onChange={event => setName(event.target.value)} maxLength={80}/></label>
        <label>Minuten<input type="number" min="1" max="1440" step="1" required value={minutes} onChange={event => setMinutes(event.target.value)}/></label>
        <Button type="submit">Timer hinzufügen</Button>
      </form>
      {timers.map(timer => {
        const remaining = remainingTime(timer, now);
        const isRunning = timer.deadline !== null && remaining > 0;
        return <div key={timer.id} className="cooking-mode-timer-card" role="group" aria-label={timer.name}>
          <strong>{timer.name}</strong><span role="timer">{formatTime(remaining)}</span>
          <div className="cooking-mode-timer-actions">
            <Button variant="secondary" aria-label={`${timer.name}: ${isRunning ? 'Pause' : 'Start'}`} disabled={remaining === 0} onClick={() => update(timer.id, isRunning ? 'pause' : 'start')}>
              {isRunning ? <Pause size={20} aria-hidden="true"/> : <Play size={20} aria-hidden="true"/>}
            </Button>
            <Button variant="secondary" aria-label={`${timer.name}: Zurücksetzen`} onClick={() => update(timer.id, 'reset')}><RotateCcw size={20} aria-hidden="true"/></Button>
            <Button variant="secondary" aria-label={`${timer.name}: Entfernen`} onClick={() => setTimers(previous => previous.filter(item => item.id !== timer.id))}><Trash2 size={20} aria-hidden="true"/></Button>
          </div>
        </div>;
      })}
    </div>}
  </section>;
}
