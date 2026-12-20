import { useId, useRef, useState } from 'react';
import { Snowflake } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { stockFreezerBox } from '../../domain/stockFreezerPlacement.js';
import { FreezerLocationPicker } from '../freezer/FreezerLocationPicker.jsx';

export function StockFreezerTransfer({ product, layouts, onAssign }) {
  const panelId = useId();
  const button = useRef(null);
  const processing = useRef(false);
  const [expected, setExpected] = useState(null);
  const [selectedBox, setSelectedBox] = useState('');
  const [saving, setSaving] = useState(false);
  const destination = stockFreezerBox(layouts, selectedBox);
  const canSave = Boolean(destination && expected && expected.boxId !== selectedBox);

  function cancel() {
    setExpected(null);
    button.current?.focus();
  }

  async function save() {
    if (!canSave || processing.current) return;
    processing.current = true;
    setSaving(true);
    try {
      if (await onAssign({
        stockId: product.id,
        freezerLayoutId: destination.layout.id,
        freezerBoxId: destination.compartment.id,
        expectedLocationId: expected.locationId,
        expectedFreezerBoxId: expected.boxId
      })) cancel();
    } finally {
      processing.current = false;
      setSaving(false);
    }
  }

  return <div className="inventory-freezer-transfer">
    <Button ref={button} variant="secondary" aria-expanded={Boolean(expected)} aria-controls={panelId}
      aria-label={`TK-Fach auswählen: ${product.name}`} disabled={saving}
      onClick={() => {
        if (expected) return cancel();
        const boxId = product.freezerBoxId || null;
        setExpected({ locationId: product.locationId, boxId });
        setSelectedBox(boxId ?? '');
      }}>
      <Snowflake size={16} aria-hidden="true"/>
      {product.freezerBoxId ? 'TK-Fach ändern' : 'In den TK legen'}
    </Button>
    <div id={panelId} hidden={!expected}>
      {expected && <fieldset disabled={saving}>
        <legend>TK-Fach für {product.name}</legend>
        <FreezerLocationPicker layouts={layouts} box={selectedBox} visualOnly allowClear={false} fitWidth onChange={({ box }) => setSelectedBox(box)}/>
        <Button type="button" disabled={!canSave} pending={saving} onClick={save}>TK-Fach speichern</Button>
        <Button type="button" variant="secondary" disabled={saving} onClick={cancel}>Abbrechen</Button>
      </fieldset>}
    </div>
  </div>;
}
