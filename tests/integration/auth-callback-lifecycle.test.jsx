import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { useAuthSession } from '../../src/features/auth/useAuthSession.js';

const { client, callback } = vi.hoisted(() => ({
  callback: { kind: null },
  client: { auth: {
    initialize: vi.fn(),
    getSession: vi.fn(),
    onAuthStateChange: vi.fn(),
    updateUser: vi.fn()
  } }
}));
vi.mock('../../src/services/supabaseClient.js', () => ({
  supabase: client,
  get initialAuthCallback() { return callback.kind; },
  markAuthCallbackHandled: () => { callback.kind = null; }
}));

const testSession = { user: { id: 'fictional-user', email: 'current@example.invalid' } };

beforeEach(() => {
  vi.clearAllMocks();
  callback.kind = null;
  client.auth.initialize.mockResolvedValue({ error: null });
  client.auth.getSession.mockResolvedValue({ data: { session: testSession }, error: null });
  client.auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  client.auth.updateUser.mockResolvedValue({ data: { user: testSession.user }, error: null });
});

function mountAuth() {
  const setBusy = vi.fn();
  const setMessage = vi.fn();
  const { result } = renderHook(() => useAuthSession({
    setBusy, setMessage,
    onSessionReset(userId) {
      result.current.activeUserRef.current = userId;
      result.current.sessionEpochRef.current += 1;
    },
    onSessionCleanup() {}
  }));
  return { result, setMessage };
}

test('a successfully validated recovery callback gates the account even if its event was delayed', async () => {
  callback.kind = 'recovery';
  const { result } = mountAuth();
  expect(result.current.session).toBeNull();
  await waitFor(() => expect(result.current.isRecovering).toBe(true));
  expect(result.current.session).toBeNull();
  await act(async () => { await result.current.completeRecovery('fictional-new-password'); });
  expect(client.auth.updateUser).toHaveBeenCalledExactlyOnceWith({ password: 'fictional-new-password' });
  expect(result.current.isRecovering).toBe(false);
  expect(result.current.session).toEqual(testSession);
});

test('a failed recovery callback never authorizes password updates on an existing session', async () => {
  callback.kind = 'recovery';
  client.auth.initialize.mockResolvedValueOnce({ error: { code: 'otp_expired' } });
  const { result, setMessage } = mountAuth();
  await waitFor(() => expect(result.current.checkingRecovery).toBe(false));
  expect(result.current.isRecovering).toBe(false);
  expect(result.current.session).toEqual(testSession);
  expect(setMessage).toHaveBeenCalledWith('Der Bestätigungslink ist ungültig oder abgelaufen. Fordere bei Bedarf eine neue E-Mail an.');
  await act(async () => { await result.current.completeRecovery('fictional-new-password'); });
  expect(client.auth.updateUser).not.toHaveBeenCalled();
});

test('email change uses the configured Site URL and does not change the local identity before confirmation', async () => {
  const { result } = mountAuth();
  await waitFor(() => expect(result.current.session).toEqual(testSession));
  let requested;
  await act(async () => { requested = await result.current.requestEmailChange('new@example.invalid'); });
  expect(requested).toBe(true);
  expect(client.auth.updateUser).toHaveBeenCalledExactlyOnceWith({ email: 'new@example.invalid' });
  expect(result.current.session.user.email).toBe(testSession.user.email);
});
