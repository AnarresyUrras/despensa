import { useAppLocale } from '../../i18n/appLocale.js';
import { useId, useState } from 'react';
import { ModalSurface } from '../../components/ui/ModalSurface.jsx';
import { IconButton } from '../../components/ui/Button.jsx';
import { Check, Clock, Snowflake, Trash2, X } from 'lucide-react';
import { DEFAULT_PORTIONS } from '../../constants/mealPlanning.js';
import { daysSince } from '../../utils/dates.js';
import { ageKey } from '../../utils/expiry.js';
import { AGE_COLOR, badgeStyle } from '../../components/ui/presentation.js';

export function PlanPicker({ day, current, meals, availableOf, fileUrls, expiring, onSave, onRemove, onClose, getReturnFocus, saving, message, todayDate = day, occupiedDates = [], unifiedPortions = false, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const number = value => formats.formatNumber(value, { useGrouping: false });
  const titleId = useId();
  const [q, setQ] = useState('');
  const [original] = useState(() => current ? structuredClone(current) : null);
  const isNew = original === null;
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
    <ModalSurface labelledBy={titleId} onClose={onClose} closeDisabled={saving} getReturnFocus={getReturnFocus}
      style={{ '--modal-width': '520px' }}>
        <div className="modal-heading">
          <h2 id={titleId}>{t('mealPlan.picker.title', { date: formats.formatWeekdayDate(chosenDay || day) })}</h2>
          <IconButton data-modal-initial-focus label={t('mealPlan.picker.close')} disabled={saving} onClick={onClose}>
            <X size={18} aria-hidden="true"/>
          </IconButton>
        </div>

        {isNew && <label style={{ display: 'grid', gap: 4, marginBlock: 8 }}>
          {t('mealPlan.picker.date')}
          <input type="date" min={todayDate} value={chosenDay} disabled={saving}
            onChange={event => setChosenDay(event.target.value)} />
        </label>}
        {isNew && chosenDay && occupiedDates.includes(chosenDay) && <p className="notice" role="status">{t('mealPlan.validation.occupied')}</p>}
        {message && <p className="notice" role="status">{message}</p>}
        {expiring.length > 0 && (
          <p className="muted" style={{ fontSize: 13 }}>
            <Clock size={13} aria-hidden="true"/> {t('mealPlan.picker.expiring', {
              names: expiring.slice(0, 5).map(x => x.name).join(', ')
            })}
          </p>
        )}

        <p className="muted" style={{ fontSize: 13, margin: '4px 0 8px' }}>
          {t('mealPlan.picker.suggestionHelp')}
        </p>

        <input
          placeholder={t('mealPlan.picker.search')}
          aria-label={t('mealPlan.picker.search')}
          value={q}
          onChange={e => setQ(e.target.value)}
          style={{ marginBottom: 8 }}
        />

        {!shown.length && (
          <p role="status" className="muted">{t('mealPlan.picker.noResults')}</p>
        )}

        {shown.map(({ m, avail }) => {
          const age = ageKey(m.date);
          const url = fileUrls[m.photoPath];
          const on = sel === m.id;
          return (
            <button
              type="button"
              key={m.id}
              aria-pressed={on}
              disabled={saving}
              onClick={() => {
                setSel(m.id);
                setPortions(String(Math.min(DEFAULT_PORTIONS, Math.max(1, avail))));
              }}
              style={{
                display: 'flex', gap: 10, alignItems: 'center', width: '100%',
                textAlign: 'left', padding: 8, marginBottom: 6, borderRadius: 10,
                cursor: 'pointer', color: 'inherit',
                border: on ? '2px solid var(--color-primary)' : '1px solid var(--color-control-border)',
                background: on ? 'var(--color-selected)' : 'var(--color-surface)'
              }}
            >
              {url
                ? <img src={url} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 8 }}/>
                : <Snowflake size={26}/>}

              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{m.name}</b>
                {!q && suggested.has(m.id) && (
                  <span style={badgeStyle('info')}>{t('mealPlan.picker.suggestion')}</span>
                )}
                <small style={{ display: 'block' }}>
                  <span
                    style={{
                      display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
                      marginRight: 5, background: AGE_COLOR[age]
                    }}
                  />
                  {t('mealPlan.picker.age', { days: number(daysSince(m.date)) })}{m.category ? ' · ' + m.category : ''}
                  {!unifiedPortions && m.small > 0 && ' · ' + t('mealPlan.picker.sizes', {
                    medium: number(m.portions - m.small), small: number(m.small)
                  })}
                </small>
              </div>

              <span style={{ whiteSpace: 'nowrap', fontSize: 13 }}>{t('mealPlan.picker.available', { amount: number(avail) })}</span>
            </button>
          );
        })}

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {t('mealPlan.picker.portions')}
            <input
              type="number"
              min="1"
              max={maxP}
              style={{ width: 70 }}
              value={portions}
              disabled={!selected || saving}
              onChange={e => setPortions(e.target.value)}
            />
          </label>

          <button
            type="button"
            className="primary"
            disabled={!selected || selected.avail <= 0 || !dateAvailable || saving || (unifiedPortions && original?.done === true)}
            onClick={() => onSave(sel, p, chosenDay, isNew, ...(unifiedPortions ? [original] : []))}
          >
            <Check size={16}/> {t('mealPlan.picker.save')}
          </button>

          {!isNew && current && (
            <button type="button" className="secondary" disabled={saving || (unifiedPortions && original?.done === true)} onClick={() => onRemove(original)}>
              <Trash2 size={15}/> {t('mealPlan.remove')}
            </button>
          )}
        </div>
      </ModalSurface>
  );
}
