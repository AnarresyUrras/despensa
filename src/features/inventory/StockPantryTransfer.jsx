import { useId, useRef, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { isPantryStockTransfer } from '../../domain/pantryStockTransfer.js';
import { groupKitchenLocationOptions } from '../../domain/kitchenLocationPresentation.js';
import { useInventoryLocale } from './inventoryLocale.js';

export function StockPantryTransfer({ product, locations, kitchenLayout, observe, onMove }) {
  const { t, formats } = useInventoryLocale();
  const panelId = useId();
  const trigger = useRef(null);
  const processing = useRef(false);
  const [draft, setDraft] = useState(null);
  const [destinationId, setDestinationId] = useState('');
  const [closed, setClosed] = useState('0');
  const [opened, setOpened] = useState('0');
  const [measure, setMeasure] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const source = draft?.expected;
  const destination = draft?.locations.find(row => row.locationId === destinationId);
  const choices = draft ? locations.filter(location => draft.locations.some(row => row.locationId === location.id)) : [];
  const groups = groupKitchenLocationOptions(choices, kitchenLayout, t('inventory.location.other'), formats.locale);
  const partialOpened = source && Number(opened) > 0 && Number(opened) < source.opened && source.openedRemaining !== null;
  const payload = source && destination && {
    stockId: draft.stockId, expected: source, locationId: destinationId, destination: destination.destination,
    closed: closed.trim() === '' ? -1 : Number(closed), opened: opened.trim() === '' ? -1 : Number(opened),
    openedRemaining: Number(opened) === 0 || source.openedRemaining === null ? null :
      Number(opened) === source.opened ? source.openedRemaining : measure.trim() === '' ? -1 : Number(measure.replace(',', '.'))
  };
  const valid = isPantryStockTransfer(payload);

  function cancel() {
    setDraft(null);
    trigger.current?.focus();
  }
  async function save() {
    if (!valid || processing.current) return;
    processing.current = true;
    setSaving(true);
    setError(false);
    try {
      if (await onMove(payload)) cancel();
      else setError(true);
    } catch {
      setError(true);
    } finally {
      processing.current = false;
      setSaving(false);
    }
  }

  return <div className="inventory-freezer-transfer">
    <Button ref={trigger} variant="secondary" aria-expanded={Boolean(draft)} aria-controls={panelId}
      aria-label={t('inventory.relocation.named', { name: product.name })} disabled={saving}
      onClick={() => {
        if (draft) return cancel();
        const observed = observe(product.id);
        if (!observed?.locations.length) return;
        setDraft(observed); setDestinationId(''); setClosed(String(observed.expected.closed)); setOpened(String(observed.expected.opened)); setMeasure(''); setError(false);
      }}>
      <ArrowLeftRight size={16} aria-hidden="true"/>{t('inventory.relocation.move')}
    </Button>
    <div id={panelId} hidden={!draft}>
      {source && <fieldset disabled={saving}>
        <legend>{t('inventory.relocation.named', { name: product.name })}</legend>
        <label>{t('inventory.relocation.destination')}
          <LocationSelect locations={choices} groups={groups} value={destinationId} onChange={event => setDestinationId(event.target.value)} t={t}/>
        </label>
        <label>{t('inventory.relocation.closed', { count: formats.formatNumber(source.closed) })}
          <input type="number" min="0" max={source.closed} step="1" value={closed} onChange={event => setClosed(event.target.value)}/>
        </label>
        <label>{t('inventory.relocation.opened', { count: formats.formatNumber(source.opened) })}
          <input type="number" min="0" max={source.opened} step="1" value={opened} onChange={event => setOpened(event.target.value)}/>
        </label>
        {partialOpened && <label>{t('inventory.relocation.remaining', { amount: formats.formatNumber(source.openedRemaining), unit: source.packUnit })}
          <input inputMode="decimal" value={measure} onChange={event => setMeasure(event.target.value)}/>
        </label>}
        {destinationId && !valid && <p className="notice" role="status">{t('inventory.relocation.invalid')}</p>}
        {error && <p role="alert">{t('inventory.relocation.failed')}</p>}
        <Button type="button" disabled={!valid} pending={saving} onClick={save}>{t('inventory.relocation.confirm')}</Button>
        <Button type="button" variant="secondary" disabled={saving} onClick={cancel}>{t('common.actions.cancel')}</Button>
      </fieldset>}
    </div>
  </div>;
}
