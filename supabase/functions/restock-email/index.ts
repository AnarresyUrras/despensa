import { createRestockEmailHandler } from './worker.mjs';

const base = Deno.env.get('SUPABASE_URL');
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const rpc = base && key ? async (name: string, args: Record<string, unknown>) => {
  const response = await fetch(`${base}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args), signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('Database operation failed');
  return response.json();
} : undefined;

// Deploy with --no-verify-jwt: the handler requires a dedicated 256-bit token
// on every request. Never expose this token or service role to the browser.
Deno.serve(createRestockEmailHandler({
  token: Deno.env.get('RESTOCK_WORKER_TOKEN'),
  appUrl: Deno.env.get('RESTOCK_APP_URL'),
  provider: Deno.env.get('RESTOCK_PROVIDER'),
  apiKey: Deno.env.get('RESEND_API_KEY'),
  rpc
}));
