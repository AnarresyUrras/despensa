import { useAppLocale } from '../i18n/appLocale.js';
import { ArrowDownToLine, ArrowUpFromLine, ArrowLeftRight } from 'lucide-react';

export function LogList({ entries, empty, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  if (!entries.length) return <p role="status" className="muted">{empty}</p>;

  return entries.map(x => (
    <div className="item-row card" key={x.id}>
      <div className="item-main">
        {x.type === 'move' ? <ArrowLeftRight aria-label={t('shared.log.move')} style={{ color: 'var(--color-muted)' }}/> : x.type === 'in'
          ? <ArrowDownToLine style={{ color: 'var(--color-success)' }}/>
          : <ArrowUpFromLine style={{ color: 'var(--color-danger)' }}/>}

        <div>
          <b>{x.name}</b>
          <small>
            {formats.formatTimestamp(x.ts, { dateOnly: x.count > 1 })} · {x.location}
            {x.count > 1 ? ' · ' + t('shared.log.bookings', {
              count: x.count,
              formattedCount: formats.formatNumber(x.count, { useGrouping: false })
            }) : ''}
            {x.by ? ' · ' + x.by : ''}
            {x.note ? ' · ' + x.note : ''}
          </small>
        </div>
      </div>

      <div className="portion">
        <b style={{ color: x.type === 'move' ? 'var(--color-muted)' : x.type === 'in' ? 'var(--color-success)' : 'var(--color-danger)' }}>
          {x.type === 'move' ? '' : x.type === 'in' ? '+' : '−'}{x.qty}
        </b>
        <small>{x.unit || t('shared.log.portions')}</small>
      </div>
    </div>
  ));
}
