import { getTursoAdminClient } from '@/lib/auth/turso-admin-store.mjs';

// The verified production binding is never a fallback for a preview or local test.
export function requestDatabase() {
  if (process.env.VERCEL_ENV === 'production') return getTursoAdminClient();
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
