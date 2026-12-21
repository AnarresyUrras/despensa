import { createClient } from '@supabase/supabase-js';
import { authCallbackKind } from './authCallback.js';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
// Capture the callback shape before Auth can remove the URL fragment.
export let initialAuthCallback = URL && KEY && typeof window !== 'undefined'
  ? authCallbackKind(window.location.href) : null;
export const supabase = URL && KEY ? createClient(URL, KEY) : null;

export function markAuthCallbackHandled() {
  initialAuthCallback = null;
}
