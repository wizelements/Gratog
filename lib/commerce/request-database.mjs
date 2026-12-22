import { createClient } from '@libsql/client';
import { isAbsolute } from 'node:path';
import { getTursoAdminClient } from '@/lib/auth/turso-admin-store.mjs';

let local;
// The verified production binding is never a fallback for a preview or local test.
export function requestDatabase() {
  if (process.env.VERCEL_ENV === 'production') return getTursoAdminClient();
  const localPath = process.env.TOG_DISPOSABLE_REQUEST_DB;
  if (localPath && !process.env.VERCEL && !process.env.VERCEL_ENV && process.env.NODE_ENV === 'development' &&
      process.env.SQUARE_ENVIRONMENT === 'sandbox' && !process.env.TURSO_DATABASE_URL && !process.env.TURSO_AUTH_TOKEN &&
      !process.env.TURSO_STAGING_DATABASE_URL && !process.env.TURSO_STAGING_AUTH_TOKEN &&
      isAbsolute(localPath) && /[\\/]requests\.db$/.test(localPath) && !/[?#]/.test(localPath)) {
    local ??= createClient({url:'file:' + localPath.replaceAll('\\', '/')});
    return local;
  }
  const url = process.env.TURSO_STAGING_DATABASE_URL;
  const token = process.env.TURSO_STAGING_AUTH_TOKEN;
  if (!url || !token || process.env.SQUARE_ENVIRONMENT !== 'sandbox' ||
      !/^(libsql|https):\/\//.test(url) || !/(staging|preview|migration-cert|sandbox)/i.test(new URL(url).hostname) ||
      process.env.TURSO_DATABASE_URL || process.env.TURSO_AUTH_TOKEN) {
    throw Error('ISOLATED_TURSO_REQUIRED');
  }
  return getTursoAdminClient({ TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: token });
}

export function allowRequestNotifications() {
  return process.env.VERCEL_ENV === 'production';
}
