import { createClient } from '@libsql/client';
import { previewBinding } from './preview-binding.mjs';
import { isAbsolute } from 'node:path';
import { getTursoAdminClient } from '@/lib/auth/turso-admin-store.mjs';

let local, staging;
// The verified production binding is never a fallback for a preview or local test.
export function requestDatabase() {
  if (process.env.VERCEL_ENV === 'production') return getTursoAdminClient();
  const localPath = process.env.TOG_DISPOSABLE_REQUEST_DB;
  const isolatedCI = process.env.GITHUB_ACTIONS === 'true' && localPath === '/tmp/requests.db' &&
    process.env.RUNNER_ENVIRONMENT === 'github-hosted';
  if (localPath && !process.env.VERCEL && !process.env.VERCEL_ENV &&
      (process.env.NODE_ENV === 'development' || isolatedCI) &&
      process.env.SQUARE_ENVIRONMENT === 'sandbox' && !process.env.TURSO_DATABASE_URL && !process.env.TURSO_AUTH_TOKEN &&
      !process.env.TURSO_STAGING_DATABASE_URL && !process.env.TURSO_STAGING_AUTH_TOKEN &&
      isAbsolute(localPath) && /[\\/]requests\.db$/.test(localPath) && !/[?#]/.test(localPath)) {
    if (local && local.path !== localPath) throw Error('DISPOSABLE_DATABASE_CHANGED');
    local ??= { path:localPath, client:createClient({url:'file:' + localPath.replaceAll('\\', '/')}) };
    return local.client;
  }
  const { url, authToken: token } = previewBinding();
  if (staging && (staging.url !== url || staging.token !== token)) throw Error('PREVIEW_BINDING_CHANGED');
  staging ??= { url, token, client: createClient({url, authToken: token}) };
  return staging.client;
}

export function allowRequestNotifications() {
  return process.env.VERCEL_ENV === 'production';
}
