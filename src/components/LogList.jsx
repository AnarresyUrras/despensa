import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { defaultFormatters, defaultTranslator } from '../i18n/index.js';

export function LogList({ entries, empty, t = defaultTranslator.t, formats = defaultFormatters }) {
  if (!entries.length) return <p className="muted">{empty}</p>;

  return entries.map(x => (
    <div className="item-row card" key={x.id}>
      <div className="item-main">
        {x.type === 'in'
          ? <ArrowDownToLine style={{ color: '#2e7d32' }}/>
          : <ArrowUpFromLine style={{ color: '#c62828' }}/>}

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
        <b style={{ color: x.type === 'in' ? '#2e7d32' : '#c62828' }}>
          {x.type === 'in' ? '+' : '−'}{x.qty}
        </b>
        <small>{x.unit || t('shared.log.portions')}</small>
      </div>
    </div>
  ));
}
