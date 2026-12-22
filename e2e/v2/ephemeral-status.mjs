import { V2_EPHEMERAL_SUPABASE_URL } from './environment.mjs';

export function parseStatus(text) {
  const out = {};
  for (const line of text.split(/\r?\n/u)) {
    const match = /^(API_URL|DB_URL|PUBLISHABLE_KEY|SECRET_KEY)="([^"\r\n]+)"$/u.exec(line.trim());
    if (match) {
      if (Object.hasOwn(out, match[1])) throw new Error('Duplicate status field.');
      out[match[1]] = match[2];
    }
  }
  if (out.API_URL !== V2_EPHEMERAL_SUPABASE_URL ||
      !/^sb_publishable_[A-Za-z0-9_-]+$/u.test(out.PUBLISHABLE_KEY ?? '') ||
      !/^sb_secret_[A-Za-z0-9_-]+$/u.test(out.SECRET_KEY ?? '')) {
    throw new Error('Local CLI status did not expose the expected loopback target and test key types.');
  }
  let db;
  try { db = new URL(out.DB_URL); } catch { throw new Error('Invalid local database status.'); }
  if (db.protocol !== 'postgresql:' || db.hostname !== '127.0.0.1' || db.port !== '54322' ||
      db.pathname !== '/postgres' || db.username !== 'postgres' || !db.password || db.search || db.hash) {
    throw new Error('Refusing to use a non-disposable database target.');
  }
  return { url: out.API_URL, publishable: out.PUBLISHABLE_KEY, secret: out.SECRET_KEY, db };
}
