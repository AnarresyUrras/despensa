import { expect, test, vi } from 'vitest';
import { readRestockEmailPreference, saveRestockEmailPreference } from '../../src/services/restockEmailPreferences.js';

const client = data => ({ rpc: vi.fn().mockResolvedValue({ data, error: null }) });

test('reads only the current household preference', async () => {
  const api = client({ enabled: false, verified: true, email: 'ignored@example.invalid' });
  expect(await readRestockEmailPreference(api, 'home')).toEqual({ enabled: false, verified: true });
  expect(api.rpc).toHaveBeenCalledExactlyOnceWith('get_restock_email_preference', { p_household_id: 'home' });
});
test('sends only the desired preference and household, not a recipient', async () => {
  const api = client({ enabled: true, verified: true });
  expect(await saveRestockEmailPreference(api, 'home', true)).toEqual({ enabled: true, verified: true });
  expect(api.rpc).toHaveBeenCalledExactlyOnceWith('set_restock_email_preference', { p_household_id: 'home', p_enabled: true });
});
test('rejects an invalid or unconfirmed receipt', async () => {
  await expect(readRestockEmailPreference(client({ enabled: 'false' }), 'home')).rejects.toThrow();
  await expect(saveRestockEmailPreference(client({ enabled: false, verified: true }), 'home', true)).rejects.toThrow();
  const api = client(null);
  await expect(saveRestockEmailPreference(api, 'home', 'true')).rejects.toThrow();
  expect(api.rpc).not.toHaveBeenCalled();
});
test('propagates a failed RPC instead of reporting success', async () => {
  const api = { rpc: vi.fn().mockResolvedValue({ error: new Error('Offline') }) };
  await expect(saveRestockEmailPreference(api, 'home', false)).rejects.toThrow('Offline');
});
