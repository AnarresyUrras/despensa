// Inspect only the callback shape. The Supabase SDK validates credentials.
export function authCallbackKind(href) {
  if (!href) return null;
  const url = new URL(href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const hasError = params => params.has('error') || params.has('error_code') || params.has('error_description');
  if (hasError(url.searchParams) || hasError(fragment)) return 'error';
  if (fragment.get('type') === 'recovery') {
    return fragment.get('access_token') && fragment.get('refresh_token') ? 'recovery' : 'error';
  }
  return null;
}

export function clearFailedAuthCallback() {
  const url = new URL(window.location.href);
  const kind = authCallbackKind(url.href);
  if (!kind) return;
  if (kind === 'recovery') {
    // Invalid recovery credentials must not remain in the browser history.
    url.hash = '';
    window.history.replaceState(window.history.state, '', url.href);
    return;
  }
  const fragment = new URLSearchParams(url.hash.slice(1));
  for (const key of ['error', 'error_code', 'error_description', 'access_token', 'refresh_token', 'token_type', 'expires_in', 'expires_at', 'type']) {
    url.searchParams.delete(key);
    fragment.delete(key);
  }
  url.hash = fragment.toString();
  window.history.replaceState(window.history.state, '', url.href);
}
