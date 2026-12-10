import React from 'react';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { fmtDate, fmtDateTime, localDay } from '../utils/dates.js';

export function LogList({ entries, empty }) {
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
            {x.count > 1 ? fmtDate(localDay(x.ts)) : fmtDateTime(x.ts)} · {x.location}
            {x.count > 1 ? ` · ${x.count} Buchungen` : ''}
            {x.by ? ' · ' + x.by : ''}
            {x.note ? ' · ' + x.note : ''}
          </small>
        </div>
      </div>

      <div className="portion">
        <b style={{ color: x.type === 'in' ? '#2e7d32' : '#c62828' }}>
          {x.type === 'in' ? '+' : '−'}{x.qty}
        </b>
        <small>{x.unit || 'Portionen'}</small>
      </div>
    </div>
  ));
}
