import { useState } from 'react';
import { Bell, Clock, AlertTriangle } from 'lucide-react';
import { useAppLocale } from '../../i18n/appLocale.js';
import { Button } from '../../components/ui/Button.jsx';
import { notificationCategories, notificationPreferences } from './notificationRules.js';
import './notifications.css';

function Preferences({ preferences, canWrite, saving, onSave, t }) {
  const [draft, setDraft] = useState(preferences);
  const numberField = (field, min, max) => <label>{t('notificationCenter.' + field)}
    <input type="number" min={min} max={max} required value={draft[field]}
      onChange={event => setDraft(previous => ({ ...previous, [field]: event.target.valueAsNumber }))}/>
  </label>;
  return <form className="notification-preferences" onSubmit={event => {
    event.preventDefault();
    void onSave(notificationPreferences(draft));
  }}>
    <fieldset disabled={!canWrite}>
      <legend>{t('notificationCenter.categories')}</legend>
      {notificationCategories.map(category => <label className="notification-checkbox" key={category}>
        <input type="checkbox" checked={draft[category]} onChange={event => setDraft(previous => ({ ...previous, [category]: event.target.checked }))}/>
        {t('notificationCenter.category.' + category)}
      </label>)}
      <div className="notification-thresholds">
        {numberField('expiryDays', 0, 90)}
        {numberField('freezerDays', 1, 730)}
        {numberField('offerDays', 1, 365)}
      </div>
      <p className="muted">{t('notificationCenter.delivery')}</p>
      <Button type="submit" pending={saving}>{t('notificationCenter.save')}</Button>
    </fieldset>
  </form>;
}

function NotificationDetails({ item, t, formats }) {
  const number = value => formats.formatNumber(value);
  const date = formats.formatDate(item.date);
  if (item.category === 'expiry') return <>
    <p>{t('notificationCenter.' + item.dateType, { date })} · {t(item.days < 0 ? 'notificationCenter.past' : item.days === 0 ? 'notificationCenter.today' : 'notificationCenter.until', { days: number(Math.abs(item.days)) })}</p>
    <p className="muted">{t('notificationCenter.' + item.dateType + 'Hint')}</p>
  </>;
  if (item.category === 'freezer') return <p>{t('notificationCenter.freezerAge', { days: number(item.days), date })} {t('notificationCenter.freezerHint')}</p>;
  if (item.category === 'low') return <p>{t('notificationCenter.lowAmount', { total: number(item.total), minimum: number(item.minimum) })}</p>;
  if (item.category === 'restock') return <p>{t(item.warning === 'threshold' ? 'notificationCenter.restockThreshold' : 'notificationCenter.restockSoon', { date })}</p>;
  if (item.promotion) return <p>{t('promotions.notice', { shop:item.shop, date, until:formats.formatDate(item.validUntil), price:formats.formatEur(item.price), size:number(item.size), unit:item.unit==='Stk'?t('shopping.row.pieces'):item.unit })}</p>;
  return <p>{t('notificationCenter.knownPrice', { shop: item.shop, date, price: formats.formatEur(item.price), size: number(item.size), unit: item.unit })}</p>;
}

export function NotificationCenter({ center, onNavigate, onAddRestock, isRestockListed, actionsDisabled }) {
  const { t, formats } = useAppLocale();
  const [category, setCategory] = useState('all');
  const [filter, setFilter] = useState('active');
  const items = center.items.filter(item => (category === 'all' || item.category === category) &&
    (filter === 'all' || (filter === 'active' ? ['unread', 'read'].includes(item.status) : item.status === filter)));
  return <div className="notification-page">
    <div className="page-title"><div><p className="eyebrow">{t('notificationCenter.personal')}</p><h1>{t('notificationCenter.title')}</h1>
      <p>{t('notificationCenter.description')}</p></div><Bell size={24} aria-hidden="true"/></div>
    {!center.ready && !center.error && <p role="status">{t('notificationCenter.loading')}</p>}
    {center.error && <div role="alert" className="card"><p>{t('notificationCenter.error')}</p>
      <Button variant="secondary" onClick={center.retry}>{t('notificationCenter.retry')}</Button></div>}
    {center.ready && <>
      {center.forecastsUnavailable && <p className="muted" role="status">{t('notificationCenter.forecastsUnavailable')}</p>}
      <details className="card notification-settings"><summary>{t('notificationCenter.preferences')}</summary>
        <Preferences key={JSON.stringify(center.preferences)} preferences={center.preferences} canWrite={center.canWrite}
          saving={center.saving} onSave={center.setPreferences} t={t}/>
      </details>
      <section className="card notification-list" aria-label={t('notificationCenter.title')}>
        <div className="notification-filters">
          <label>{t('notificationCenter.categories')}<select value={category} onChange={event => setCategory(event.target.value)}>
            <option value="all">{t('notificationCenter.all')}</option>
            {notificationCategories.map(key => <option key={key} value={key}>{t('notificationCenter.category.' + key)}</option>)}
          </select></label>
          <label>{t('notificationCenter.filter')}<select value={filter} onChange={event => setFilter(event.target.value)}>
            {['active', 'unread', 'read', 'snoozed', 'dismissed', 'all'].map(key =>
              <option key={key} value={key}>{t('notificationCenter.' + key)}</option>)}
          </select></label>
        </div>
        {!items.length && <p role="status" className="muted">{t('notificationCenter.empty')}</p>}
        <ul className="notification-items">
          {items.map(item => <li key={item.id} className="notification-item" data-category={item.category} data-status={item.status}>
            <div className="notification-item-title">
              {item.category === 'expiry' && item.days <= 0 ? <AlertTriangle size={18} aria-hidden="true"/> : <Clock size={18} aria-hidden="true"/>}
              <div><h2>{item.name}</h2><small>{t('notificationCenter.category.' + item.category)} · {t('notificationCenter.' + item.status)}
                {item.location ? ' · ' + item.location : ''}</small></div>
            </div>
            <NotificationDetails item={item} t={t} formats={formats}/>
            <div className="notification-actions">
              <Button variant="secondary" disabled={actionsDisabled} onClick={() => onNavigate(item)}>{t('notificationCenter.open')}</Button>
              {item.category === 'low' && <Button variant="outline" disabled={actionsDisabled} onClick={() => onNavigate({ ...item, destination: 'shopping' })}>{t('notificationCenter.shopping')}</Button>}
              {item.category === 'restock' && (isRestockListed?.(item.product)
                ? <small>{t('notificationCenter.listed')}</small>
                : onAddRestock && <Button disabled={actionsDisabled} onClick={() => onAddRestock(item.product, item.rule)}>{t('notificationCenter.addRestock')}</Button>)}
              <Button variant="outline" disabled={!center.canWrite} onClick={() => center.setStatus(item.id, item.status === 'unread' ? 'read' : 'unread')}>
                {t(item.status === 'unread' ? 'notificationCenter.markRead' : 'notificationCenter.restore')}
              </Button>
              <Button variant="outline" disabled={!center.canWrite} onClick={() => center.setStatus(item.id, 'snoozed')}>{t('notificationCenter.snooze')}</Button>
              <Button variant="outline" disabled={!center.canWrite} onClick={() => center.setStatus(item.id, 'dismissed')}>{t('notificationCenter.dismiss')}</Button>
            </div>
          </li>)}
        </ul>
        <p className="muted">{t('notificationCenter.dynamicHint')}</p>
      </section>
    </>}
  </div>;
}
