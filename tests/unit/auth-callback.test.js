import { afterEach, describe, expect, test } from 'vitest';
import { authCallbackKind, clearFailedAuthCallback } from '../../src/services/authCallback.js';

afterEach(() => window.history.replaceState({}, '', '/'));

describe('EMAIL-02: Auth callback classification', () => {
  test.each([
    ['https://www.squiroo.app/', null],
    ['https://www.squiroo.app/#type=recovery', 'error'],
    ['https://www.squiroo.app/#type=recovery&access_token=synthetic', 'error'],
    ['https://www.squiroo.app/#type=recovery&access_token=&refresh_token=', 'error'],
    ['https://www.squiroo.app/#type=recovery&access_token=synthetic&refresh_token=synthetic', 'recovery'],
    ['https://www.squiroo.app/#type=signup&access_token=synthetic&refresh_token=synthetic', null],
    ['https://www.squiroo.app/?error_code=otp_expired', 'error'],
    ['https://www.squiroo.app/#error_code=otp_expired&error_description=fictional', 'error']
  ])('classifies %s without returning credential values', (url, kind) => {
    expect(authCallbackKind(url)).toBe(kind);
  });

  test('removes callback errors and preserves other query parameters', () => {
    window.history.replaceState({}, '', '/?other=keep#error_code=otp_expired&error_description=fictional');
    clearFailedAuthCallback();
    expect(window.location.search).toBe('?other=keep');
    expect(window.location.hash).toBe('');
  });

  test('clears invalid recovery credentials', () => {
    window.history.replaceState({}, '', '/#type=recovery&access_token=synthetic&refresh_token=synthetic');
    clearFailedAuthCallback();
    expect(window.location.hash).toBe('');
  });
});
