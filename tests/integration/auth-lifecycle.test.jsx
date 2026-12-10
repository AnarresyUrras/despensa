import React from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

const unsubscribe = vi.fn();
const client = {
  auth: {
    getSession: vi.fn(),
    onAuthStateChange: vi.fn(),
    signInWithPassword: vi.fn(),
    signUp: vi.fn()
  },
  from: vi.fn(),
  removeChannel: vi.fn()
};
let App;

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.invalid');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fictional-test-key');
  createClient.mockReturnValue(client);
  ({ default: App } = await import('../../src/App.jsx'));
});

afterAll(() => vi.unstubAllEnvs());

beforeEach(() => {
  vi.clearAllMocks();
  client.auth.getSession.mockResolvedValue({ data: { session: null } });
  client.auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe } } });
  client.auth.signInWithPassword.mockResolvedValue({ error: null });
  client.auth.signUp.mockResolvedValue({ error: null });
});

async function enterCredentials() {
  await act(async () => { render(<App />); });
  fireEvent.change(screen.getByLabelText('E-Mail-Adresse'), { target: { value: 'test@example.invalid' } });
  fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'fictional-password' } });
}

function expectNoPrivateAccess() {
  expect(client.from).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
}

describe('ARCH-05: Authentication lifecycle characterization', () => {
  test('failed login retains credentials, displays the error and releases the busy state', async () => {
    client.auth.signInWithPassword.mockResolvedValueOnce({ error: { message: 'Simulated login failure' } });
    await enterCredentials();
    const button = screen.getByRole('button', { name: 'Anmelden' });
    await act(async () => { fireEvent.click(button); });
    expect(await screen.findByText('Simulated login failure')).toBeTruthy();
    expect(client.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'test@example.invalid', password: 'fictional-password' });
    expect(screen.getByLabelText('E-Mail-Adresse').value).toBe('test@example.invalid');
    expect(screen.getByLabelText('Passwort').value).toBe('fictional-password');
    expect(button.disabled).toBe(false);
    expectNoPrivateAccess();
  });

  test('failed registration remains in signup mode and permits another attempt', async () => {
    client.auth.signUp.mockResolvedValueOnce({ error: { message: 'Simulated registration failure' } });
    await enterCredentials();
    fireEvent.click(screen.getByRole('button', { name: 'Konto erstellen' }));
    const button = screen.getByRole('button', { name: 'Registrieren' });
    await act(async () => { fireEvent.click(button); });
    expect(await screen.findByText('Simulated registration failure')).toBeTruthy();
    expect(client.auth.signUp).toHaveBeenCalledWith({ email: 'test@example.invalid', password: 'fictional-password' });
    expect(client.auth.signInWithPassword).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Konto erstellen' })).toBeTruthy();
    expect(button.disabled).toBe(false);
    expectNoPrivateAccess();
  });

  test('a newer sign-out event wins over a delayed initial session and unmount unsubscribes', async () => {
    let resolveSession;
    client.auth.getSession.mockReturnValueOnce(new Promise(resolve => { resolveSession = resolve; }));
    const { unmount } = render(<App />);
    const callback = client.auth.onAuthStateChange.mock.calls[0][0];
    await act(async () => { callback('SIGNED_OUT', null); });
    await act(async () => {
      resolveSession({ data: { session: { user: { id: 'old-user', email: 'old@example.invalid' } } } });
    });
    expect(screen.getByRole('heading', { name: 'Anmelden' })).toBeTruthy();
    expectNoPrivateAccess();
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe('ARCH-05: Authentication event continuity', () => {
  function sessionFor(id) {
    return { user: { id, email: `${id}@example.invalid` } };
  }

  function mockNoMembership() {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      limit: vi.fn(() => query),
      maybeSingle: vi.fn(async () => ({ data: null, error: null }))
    };
    client.from.mockReturnValueOnce(query);
  }

  test('a delayed login result cannot publish an error after the active identity changes', async () => {
    let resolveLogin;
    client.auth.signInWithPassword.mockReturnValueOnce(new Promise(resolve => { resolveLogin = resolve; }));
    await enterCredentials();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Anmelden' })); });
    const callback = client.auth.onAuthStateChange.mock.calls[0][0];
    mockNoMembership();
    await act(async () => { callback('SIGNED_IN', sessionFor('new-user')); });
    expect(await screen.findByRole('heading', { name: 'Haushalt einrichten' })).toBeTruthy();
    await act(async () => { callback('SIGNED_OUT', null); });
    await act(async () => { resolveLogin({ error: { message: 'Obsolete login error' } }); });
    expect(screen.getByRole('heading', { name: 'Anmelden' })).toBeTruthy();
    expect(screen.queryByText('Obsolete login error')).toBeNull();
    expect(screen.getByLabelText('E-Mail-Adresse').value).toBe('');
    expect(screen.getByLabelText('Passwort').value).toBe('');
    expect(screen.getByRole('button', { name: 'Anmelden' }).disabled).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  test('same-user token refresh preserves household setup drafts and the subscription', async () => {
    const session = sessionFor('test-user');
    client.auth.getSession.mockResolvedValueOnce({ data: { session } });
    mockNoMembership();
    await act(async () => { render(<App />); });
    const name = await screen.findByPlaceholderText('Name des Haushalts');
    fireEvent.change(name, { target: { value: 'Fictional household draft' } });
    const callback = client.auth.onAuthStateChange.mock.calls[0][0];
    await act(async () => { callback('TOKEN_REFRESHED', { ...session, access_token: 'fictional-token' }); });
    expect(screen.getByPlaceholderText('Name des Haushalts').value).toBe('Fictional household draft');
    expect(client.from).toHaveBeenCalledTimes(1);
    expect(client.auth.onAuthStateChange).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });
});
