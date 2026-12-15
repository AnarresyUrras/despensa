import { useState } from 'react';
import { Check, Clock, Snowflake, Trash2, X } from 'lucide-react';
import { DEFAULT_PORTIONS } from '../../constants/mealPlanning.js';
import { dayLabel, daysSince } from '../../utils/dates.js';
import { ageKey } from '../../utils/expiry.js';
import { AGE_COLOR, badgeStyle } from '../../components/ui/presentation.js';

export function PlanPicker({ day, current, meals, availableOf, fileUrls, expiring, onSave, onRemove, onClose, saving, message, todayDate = day, occupiedDates = [] }) {
  const [q, setQ] = useState('');
  const [isNew] = useState(!current);
  const [chosenDay, setChosenDay] = useState(day);
  const dateAvailable = !isNew || (/^\d{4}-\d{2}-\d{2}$/.test(chosenDay) &&
    chosenDay >= todayDate && !occupiedDates.includes(chosenDay));
  const [sel, setSel] = useState(current?.mealId || '');
  const [portions, setPortions] = useState(String(current?.portions || DEFAULT_PORTIONS));

  const list = meals
    .map(m => ({ m, avail: availableOf(m) }))
    .filter(x => x.avail > 0 || x.m.id === current?.mealId)
    .sort((a, b) => a.m.date.localeCompare(b.m.date));
  const suggested = new Set(list.slice(0, 3).map(x => x.m.id));
  const shown = list.filter(x => x.m.name.toLowerCase().includes(q.toLowerCase()));
  const selected = list.find(x => x.m.id === sel);
  const maxP = selected ? Math.max(1, selected.avail) : 1;
  const p = Math.min(maxP, Math.max(1, Math.round(Number(portions) || 1)));

  return (
    <div
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12
      }}
    >
      <div
        className="card"
        style={{
          background: '#fff', maxWidth: 520, width: '100%',
          maxHeight: '88vh', overflowY: 'auto', padding: 16
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <b style={{ fontSize: 17 }}>Essen planen · {dayLabel(chosenDay || day)}</b>
          <button type="button" className="icon-btn" disabled={saving} onClick={onClose}>
            <X size={18}/>
          </button>
        </div>

        {isNew && <label style={{ display: 'grid', gap: 4, marginBlock: 8 }}>
          Datum
          <input type="date" min={todayDate} value={chosenDay} disabled={saving}
            onChange={event => setChosenDay(event.target.value)} />
        </label>}
        {isNew && chosenDay && occupiedDates.includes(chosenDay) && <p className="notice" role="status">Für diesen Tag ist bereits ein Essen geplant.</p>}
        {message && <p className="notice" role="status">{message}</p>}
        {expiring.length > 0 && (
          <p className="muted" style={{ fontSize: 13 }}>
            <Clock size={13}/> Läuft bald ab im Vorrat:{' '}
            {expiring.slice(0, 5).map(x => x.name).join(', ')}
          </p>
        )}

        <p className="muted" style={{ fontSize: 13, margin: '4px 0 8px' }}>
          ★ = Vorschlag: die ältesten Gerichte zuerst verbrauchen.
        </p>

        <input
          placeholder="Gericht suchen…"
          value={q}
          onChange={e => setQ(e.target.value)}
          style={{ marginBottom: 8 }}
        />

        {!shown.length && (
          <p className="muted">Keine Gerichte mit freien Portionen gefunden.</p>
        )}

        {shown.map(({ m, avail }) => {
          const age = ageKey(m.date);
          const url = fileUrls[m.photoPath];
          const on = sel === m.id;
          return (
            <button
              type="button"
              key={m.id}
              onClick={() => {
                setSel(m.id);
                setPortions(String(Math.min(DEFAULT_PORTIONS, Math.max(1, avail))));
              }}
              style={{
                display: 'flex', gap: 10, alignItems: 'center', width: '100%',
                textAlign: 'left', padding: 8, marginBottom: 6, borderRadius: 10,
                cursor: 'pointer', color: 'inherit',
                border: on ? '2px solid #2f6f4f' : '1px solid #dfe2d8',
                background: on ? '#eef6f0' : '#fff'
              }}
            >
              {url
                ? <img src={url} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 8 }}/>
                : <Snowflake size={26}/>}

              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{m.name}</b>
                {!q && suggested.has(m.id) && (
                  <span style={badgeStyle('info')}>★ Vorschlag</span>
                )}
                <small style={{ display: 'block' }}>
                  <span
                    style={{
                      display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
                      marginRight: 5, background: AGE_COLOR[age]
                    }}
                  />
                  {daysSince(m.date)} Tage{m.category ? ' · ' + m.category : ''}
                  {m.small > 0 ? ` · ${m.portions - m.small}× M, ${m.small}× S` : ''}
                </small>
              </div>

              <span style={{ whiteSpace: 'nowrap', fontSize: 13 }}>{avail} frei</span>
            </button>
          );
        })}

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            Portionen
            <input
              type="number"
              min="1"
              max={maxP}
              style={{ width: 70 }}
              value={portions}
              disabled={!selected}
              onChange={e => setPortions(e.target.value)}
            />
          </label>

          <button
            type="button"
            className="primary"
            disabled={!selected || selected.avail <= 0 || !dateAvailable || saving}
            onClick={() => onSave(sel, p, chosenDay, isNew)}
          >
            <Check size={16}/> Speichern
          </button>

          {!isNew && current && (
            <button type="button" className="secondary" disabled={saving} onClick={onRemove}>
              <Trash2 size={15}/> Entfernen
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
