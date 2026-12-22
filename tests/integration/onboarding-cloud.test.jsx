import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { createOnboardingScope, onboardingStorageKey } from '../../src/features/onboarding/onboardingProgress.js';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

const USER = '00000000-0000-4000-8000-000000000001';
const HID = '00000000-0000-4000-8000-000000000002';
const PROJECT = 'https://onboarding.example.invalid';
const HOUSEHOLD = { id: HID, name: 'Fictional home', join_code: 'FICTIONAL-CODE' };
const progressKey = onboardingStorageKey(createOnboardingScope({ mode: 'cloud', projectUrl: PROJECT, userId: USER, householdId: HID }));
const categories = [
  { id: 'cat:schrank-1', name: 'Schrank 1' },
  { id: 'cat:schrank-2', name: 'Schrank 2' },
  { id: 'cat:kuehlschrank', name: 'Kühlschrank' }
];
const stock = { id: 'fictional-stock', name: 'Fictional beans', location: 'Schrank 1', unit: 'Packungen', closed: 2, opened: 0 };
const record = (kind, data) => ({ id: data.id, kind, data, household_id: HID });
const stockRows = () => [...categories.map(category => record('cat', category)), record('stock', stock)];
let App, rows, membership;

const membershipRead = vi.fn(async () => ({ data: membership, error: null }));
const upsert = vi.fn(async (inserted, options) => {
  if (options?.ignoreDuplicates) for (const row of inserted) if (!rows.some(prior => prior.id === row.id)) rows.push(row);
  return { error: null };
});
const rpc = vi.fn(async () => ({ data: HID, error: null }));
const householdRead = vi.fn(async () => ({ data: HOUSEHOLD, error: null }));
const channel = {
  on: vi.fn(() => channel),
  subscribe: vi.fn(callback => { callback?.('SUBSCRIBED'); return channel; })
};
const client = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { user: { id: USER, email: 'fictional@example.invalid' } } } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } }))
  },
  rpc,
  from: vi.fn(table => {
    let cursor = null, limit = 1000;
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      limit: vi.fn(value => { limit = value; return query; }),
      gt: vi.fn((_key, value) => { cursor = value; return query; }),
      order: vi.fn(async () => ({ data: rows.slice().sort((a, b) => a.id.localeCompare(b.id))
        .filter(row => cursor === null || row.id > cursor).slice(0, limit)
        .map((row, i) => ({ ...row, seq: i + 1 })), error: null })),
      maybeSingle: table === 'household_members' ? membershipRead : vi.fn(async () => ({ data: null, error: null })),
      single: householdRead,
      upsert
    };
    return query;
  }),
  channel: vi.fn(() => channel),
  removeChannel: vi.fn(),
  storage: { from: vi.fn(() => ({ createSignedUrls: vi.fn(async () => ({ data: [], error: null })) })) }
};

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', PROJECT);
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fictional-test-key');
  vi.stubEnv('VITE_OUTBOX_ENABLED', 'false');
  createClient.mockReturnValue(client);
  ({ default: App } = await import('../../src/App.jsx'));
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  rows = [];
  membership = null;
  membershipRead.mockClear();
  rpc.mockClear();
  householdRead.mockClear();
  upsert.mockClear();
});
const button = name => screen.getByRole('button', { name, exact: true });
const guide = () => within(screen.getByRole('region', { name: 'Erste Schritte' }));
const synchronized = () => screen.findByText('Synchronisiert', { selector: 'header span' });
const assertNoGuide = () => expect(screen.queryByRole('region', { name: 'Erste Schritte' })).toBeNull();

test('first creation waits for verified absence of membership and makes only the existing setup writes', async () => {
  let finishMembership;
  membershipRead.mockImplementationOnce(() => new Promise(resolve => { finishMembership = resolve; }));
  render(<App/>);
  await screen.findByText('Haushaltszugriff wird geprüft …');
  expect(screen.queryByRole('button', { name: 'Haushalt erstellen' })).toBeNull();
  assertNoGuide();
  expect(rpc).not.toHaveBeenCalled();
  // The checking UI may render before the asynchronous membership query starts.
  await waitFor(() => expect(finishMembership).toBeTypeOf('function'));
  await act(async () => finishMembership({ data: null, error: null }));
  fireEvent.click(await screen.findByRole('button', { name: 'Haushalt erstellen' }));
  await synchronized();
  expect(rpc).toHaveBeenCalledWith('create_household', { household_name: 'Unser Zuhause' });
  expect(guide().getByText(/Dein Haushalt ist bereit/)).toBeTruthy();
  expect(localStorage.getItem(progressKey)).toBeNull();
  expect(upsert).toHaveBeenCalledTimes(2); // existing legacy initialization and migration marker
  expect(upsert.mock.calls[0][0]).toEqual(expect.arrayContaining(categories.map(category => expect.objectContaining({ id: category.id, kind: 'cat' }))));
  expect(upsert.mock.calls[1][0]).toEqual({ household_id: HID, data: { migrated: true } });
  const before = structuredClone(rows);
  fireEvent.click(button('Anleitung starten'));
  fireEvent.click(guide().getByRole('button', { name: 'Küche erkunden überspringen' }));
  fireEvent.click(button('Anleitung ausblenden'));
  expect(JSON.parse(localStorage.getItem(progressKey)).progress.status).toBe('dismissed');
  expect(rows).toEqual(before);
  expect(upsert).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test('invited member receives optional orientation only after successful join and sees existing records', async () => {
  rows = stockRows();
  const before = structuredClone(rows);
  render(<App/>);
  const join = await screen.findByRole('button', { name: 'Beitreten' });
  fireEvent.change(screen.getByPlaceholderText('Einladungscode'), { target: { value: ' fictional-code ' } });
  fireEvent.click(join);
  await synchronized();
  expect(rpc).toHaveBeenCalledWith('join_household', { invite_code: 'FICTIONAL-CODE' });
  expect(guide().getByText(/Vorhandene Produkte und Lagerorte bleiben unverändert/)).toBeTruthy();
  fireEvent.click(button('Anleitung starten'));
  fireEvent.click(guide().getByRole('button', { name: 'Erstes Produkt im Vorrat öffnen' }));
  fireEvent.click(button('Vorhandenen Vorrat angesehen'));
  expect(JSON.parse(localStorage.getItem(progressKey)).progress.steps.firstProduct).toBe('completed');
  expect(rows).toEqual(before);
  expect(upsert).not.toHaveBeenCalled();
  expect(rpc.mock.calls.filter(([name]) => name === 'create_household' || name === 'join_household')).toHaveLength(1);
});

test('an established verified household is not presented as a new household even if its stock is empty', async () => {
  membership = { household_id: HID, households: HOUSEHOLD };
  rows = categories.map(category => record('cat', category));
  render(<App/>);
  await synchronized();
  assertNoGuide();
  expect(rpc).not.toHaveBeenCalled();
  const before = structuredClone(rows);
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Hauptnavigation' })).getByRole('button', { name: 'Einstellungen' }));
  fireEvent.click(button('Anleitung starten'));
  expect(guide().getByRole('button', { name: 'Erstes Produkt im Vorrat öffnen' })).toBeTruthy();
  expect(rows).toEqual(before);
  expect(upsert).not.toHaveBeenCalled();
});

test('failed membership lookup does not expose create/join until an explicit retry succeeds', async () => {
  membershipRead.mockResolvedValueOnce({ data: null, error: { message: 'Fictional membership error' } });
  render(<App/>);
  const retry = await screen.findByRole('button', { name: 'Erneut prüfen' });
  expect(screen.queryByRole('button', { name: 'Haushalt erstellen' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Beitreten' })).toBeNull();
  assertNoGuide();
  fireEvent.click(retry);
  await screen.findByRole('button', { name: 'Beitreten' });
  expect(rpc).not.toHaveBeenCalled();
  expect(localStorage.getItem(progressKey)).toBeNull();
});

test('failed join retains the form and does not create guide progress or household rows', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'Código de invitación no válido' } });
  render(<App/>);
  const join = await screen.findByRole('button', { name: 'Beitreten' });
  fireEvent.change(screen.getByPlaceholderText('Einladungscode'), { target: { value: 'fictional-code' } });
  fireEvent.click(join);
  await waitFor(() => expect(join.disabled).toBe(false));
  expect(screen.getByRole('alert').textContent).toBe('Ungültiger Einladungscode.');
  expect(screen.getByPlaceholderText('Einladungscode').value).toBe('fictional-code');
  assertNoGuide();
  expect(localStorage.getItem(progressKey)).toBeNull();
  expect(upsert).not.toHaveBeenCalled();
});

test('a successful creation with a failed follow-up read requires membership recheck, not another creation', async () => {
  householdRead.mockResolvedValueOnce({ data: null, error: { message: 'Fictional interrupted read' } });
  render(<App/>);
  fireEvent.click(await screen.findByRole('button', { name: 'Haushalt erstellen' }));
  const retry = await screen.findByRole('button', { name: 'Erneut prüfen' });
  assertNoGuide();
  expect(screen.queryByRole('button', { name: 'Haushalt erstellen' })).toBeNull();
  expect(rpc).toHaveBeenCalledTimes(1);
  membership = { household_id: HID, households: HOUSEHOLD };
  rows = categories.map(category => record('cat', category));
  fireEvent.click(retry);
  await synchronized();
  expect(guide().getByText(/Dein Haushalt ist bereit/)).toBeTruthy();
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(upsert).not.toHaveBeenCalled();
  expect(localStorage.getItem(progressKey)).toBeNull();
});

test('an ambiguous RPC transport error requires a fresh membership check', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { code: '', message: 'Fictional network error' } });
  render(<App/>);
  fireEvent.click(await screen.findByRole('button', { name: 'Haushalt erstellen' }));
  const retry = await screen.findByRole('button', { name: 'Erneut prüfen' });
  assertNoGuide();
  expect(screen.queryByRole('button', { name: 'Haushalt erstellen' })).toBeNull();
  fireEvent.click(retry);
  await screen.findByRole('button', { name: 'Haushalt erstellen' });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(upsert).not.toHaveBeenCalled();
});
