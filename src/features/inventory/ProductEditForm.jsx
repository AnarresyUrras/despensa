import { useState } from 'react';
import { stockPlacementForm } from '../../domain/stockFreezerPlacement.js';
import { StockPlacementFields } from './StockPlacementFields.jsx';
import { StockPackageFields } from './StockPackageFields.jsx';
import { stockPackageFormValues } from './stockPackageForm.js';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { ConsumptionRuleFields } from './ConsumptionRuleEditor.jsx';
import { useConsumptionRule } from './ConnectedConsumptionRule.jsx';
import { buildProductConsumptionChange, createConsumptionDraft } from '../../domain/inventory/productConsumptionChange.js';
import { today } from '../../utils/dates.js';

export function ProductEditForm({ product, fields, onCancel, onSave, connection, freezerLayouts = [] }) {
  const available = Boolean(connection?.available && globalThis.navigator?.onLine !== false);
  const { rule, error: lookupError, confirmed, retry } = useConsumptionRule({
    client: connection?.client, householdId: connection?.householdId, stockId: product.id, refresh: available, snapshot: connection?.snapshot
  });
  // Pin the rule revision when the user first changes the draft. A subsequent
  // read must never silently rebase a user's edits onto a concurrent revision.
  const [edit, setEdit] = useState(null);
  const [error, setError] = useState('');
  const baseRule = edit ? edit.rule : rule;
  const draft = edit ? edit.draft : baseRule ? createConsumptionDraft(product.unit, today(), baseRule) : null;
  const ready = baseRule !== undefined;
  const conflict = Boolean(edit && confirmed && rule !== undefined &&
    (rule?.revision ?? null) !== (edit.rule?.revision ?? null));
  const ruleAvailable = available && confirmed && !conflict;

  function submit(values) {
    let change;
    try {
      // Do not touch the rule on an ordinary edit if the lookup failed or
      // has not finished. The server still enforces the stock/unit guards.
      if (ready && (edit || (baseRule && values.unit !== product.unit))) {
        if (conflict) throw new Error('Verbrauchsregel wurde geändert. Bitte Bearbeitung neu öffnen.');
        change = buildProductConsumptionChange({ draft, rule: baseRule, unit: values.unit, available: ruleAvailable });
      }
    } catch (failure) {
      setError(failure.message);
      return;
    }
    setError('');
    onSave(values, change);
  }

  const locations = fields.find(([key]) => key === 'locationId')?.[3] ?? [];
  return <EditForm fields={[...fields, ['freezerBoxId']]} initial={{ ...product, ...stockPlacementForm(product, locations), ...stockPackageFormValues(product) }}
    renderField={(key, values, setValues) => {
      if (key === 'locationId') return <StockPlacementFields key="placement" locations={locations}
        layouts={freezerLayouts} selected={values.locationId} boxId={values.freezerBoxId}
        onSelect={locationId => setValues(previous => ({ ...previous, locationId, freezerBoxId: '' }))}
        onBox={freezerBoxId => setValues(previous => ({ ...previous, freezerBoxId }))}/>;
      if (key === 'freezerBoxId') return null;
      if (key === 'packSize') return <StockPackageFields key="package-fields" values={values} onChange={setValues}/>;
      if (key === 'packUnit' || key === 'remainingPercent') return null;
      return undefined;
    }} onCancel={onCancel} onSave={submit}
    renderExtra={values => <>
      {connection && !ready && <div className="inventory-consumption-form">
        <p className="muted" role="status">{!available ? 'Verbrauchsregeln können nur bei aktiver Cloud-Verbindung bearbeitet werden.' : lookupError ? 'Verbrauchsregel konnte nicht geladen werden. Die Produktdaten können ohne Regeländerung gespeichert werden.' : 'Verbrauchsregel wird geladen…'}</p>
        {lookupError && available && <Button variant="secondary" onClick={retry}>Verbrauchsregel neu laden</Button>}
      </div>}
      {conflict && <p className="inventory-consumption-error" role="alert">Verbrauchsregel wurde auf einem anderen Gerät geändert. Entwurf bleibt erhalten. Bitte Bearbeitung neu öffnen.</p>}
      {ready && lookupError && <p className="inventory-consumption-error" role="status">Verbrauchsregel konnte nicht aktualisiert werden. <Button variant="secondary" onClick={retry}>Neu laden</Button></p>}
      {ready && <ConsumptionRuleFields unit={values.unit} startDate={today()} draft={draft} existingRule={baseRule} available={ruleAvailable}
        requireValues={Boolean(edit || values.unit !== product.unit || !baseRule || baseRule.stockUnit === product.unit)}
        onChange={next => { setEdit({ rule: baseRule, draft: next }); setError(''); }}/>}
      {!connection && <p className="muted">Automatischer Verbrauch benötigt einen verbundenen Cloud-Haushalt.</p>}
      {error && <p className="inventory-consumption-error" role="alert">{error}</p>}
    </>}/>;
}
