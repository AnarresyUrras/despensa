import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { HouseholdSettings } from '../../src/features/household/HouseholdSettings.jsx';
import { InventoryView } from '../../src/features/inventory/InventoryView.jsx';
import { createI18n, createLocaleFormatters } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';

const es = {
  inventory: { 'location.addPets': 'Añadir Mascotas' },
  notifications: {
    'restock.label': 'Avisos de reposición por correo',
    'restock.optIn': 'Avisos por correo',
    'restock.saveUnconfirmed': 'No se confirmó el cambio. Vuelve a cargar.',
    'restock.reload': 'Volver a cargar'
  }
};
const catalogs = createI18n({ de, es }, { strict: true });
const spanish = catalogs.forLocale('es-ES').t;
const household = Object.freeze({ id: 'fictional-home', name: 'User home {name}' });

test('localized email controls and retry preserve the household ID and boolean opt-in', async () => {
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: { enabled: false, verified: true }, error: null })
    .mockRejectedValueOnce(new Error('Lost response'))
    .mockResolvedValueOnce({ data: { enabled: true, verified: true }, error: null });
  const client = { rpc: (name, args) => name === 'get_household_invitation'
    ? Promise.resolve({ data: { role: 'member', code: null, revision: '00000000-0000-4000-8000-000000000001' } }) : rpc(name, args) };
  const page = t => <HouseholdSettings cloudEnabled signedIn household={household} client={client} t={t}/>;
  const { rerender } = render(page(spanish));
  const section = within(screen.getByRole('region', { name: 'Avisos de reposición por correo' }));
  expect(section.getByRole('heading', { name: 'Nachkaufhinweise' })).toBeTruthy();
  expect(screen.getByText(household.name)).toBeTruthy();
  const checkbox = await section.findByRole('checkbox', { name: 'Avisos por correo' });
  expect(checkbox.checked).toBe(false);
  fireEvent.click(checkbox);
  await section.findByText('No se confirmó el cambio. Vuelve a cargar.');
  expect(section.queryByRole('checkbox')).toBeNull();
  expect(rpc).toHaveBeenLastCalledWith('set_restock_email_preference', {
    p_household_id: household.id, p_enabled: true
  });

  // Status changes language without re-reading or clearing the failed attempt.
  rerender(page(catalogs.forLocale('de').t));
  await screen.findByText('Speichern nicht bestätigt. Bitte neu laden.');
  expect(rpc).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
  expect((await screen.findByRole('checkbox', { name: 'E-Mail-Hinweise' })).checked).toBe(true);
  expect(rpc).toHaveBeenLastCalledWith('get_restock_email_preference', { p_household_id: household.id });
});

test('the translated pet shortcut keeps the canonical location name', () => {
  const addCategory = vi.fn();
  const page = locations => <InventoryView t={spanish} formats={createLocaleFormatters('es-ES')} stockView="stock"
    locations={locations} stockGroups={[]} stockCount={0} addCategory={addCategory}
    searchBox={() => null} isEditing={() => false}/>;
  const { rerender } = render(page([]));
  fireEvent.click(screen.getByRole('button', { name: 'Añadir Mascotas' }));
  expect(addCategory).toHaveBeenCalledExactlyOnceWith('Haustiere');
  rerender(page([{ id: 'pets', name: 'Haustiere' }]));
  expect(screen.queryByRole('button', { name: 'Añadir Mascotas' })).toBeNull();
});
