import { useState } from 'react';
import { HouseholdOwnershipSettings } from './HouseholdOwnershipSettings.jsx';
import { LocalePicker } from '../../i18n/LocalePicker.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { RestockEmailSettings } from './RestockEmailSettings.jsx';
import { HouseholdHelp } from './HouseholdHelp.jsx';
import { HouseholdInvitationSettings } from './HouseholdInvitationSettings.jsx';

export function HouseholdSettings({ cloudEnabled, signedIn, household, disabled = false, client, t: translator }) {
  const { t } = useAppLocale(translator);
  const [ownershipVersion, setOwnershipVersion] = useState(0);
  const canAccessHousehold = Boolean(cloudEnabled && signedIn && household?.id);

  return (
    <>
      <div className="page-title">
        <div><h1>{t('household.settings.heading')}</h1><p>{t('household.settings.description')}</p></div>
      </div>
      <section className="card household-settings" aria-label={t('household.settings.region')}>
        <h2>{t('household.settings.household')}</h2>
        {canAccessHousehold ? (
          <>
            <p>{household.name}</p>
            {client ? <HouseholdInvitationSettings key={household.id + ":" + ownershipVersion} client={client} householdId={household.id} disabled={disabled} t={t}/>
              : <p className="muted">{t('household.settings.noCode')}</p>}
          </>
        ) : (
          <p className="muted">{cloudEnabled ? t('household.settings.needsHousehold') : t('household.settings.local')}</p>
        )}
      </section>
      {canAccessHousehold && client && <HouseholdOwnershipSettings key={household.id} client={client} householdId={household.id}
        disabled={disabled} t={t} onOwnershipChanged={() => setOwnershipVersion(value => value + 1)}/>}
      <LocalePicker/>
      <HouseholdHelp t={t}/>
      {canAccessHousehold && client && <RestockEmailSettings key={household.id} client={client} householdId={household.id} disabled={disabled} t={t}/>}
    </>
  );
}
