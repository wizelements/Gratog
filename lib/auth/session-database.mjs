import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { ensureTursoAdminSchema } from '@/lib/auth/turso-admin-store.mjs';

// Login, session validation and CSRF must see the same store as both inboxes.
// Only production may initialize the real owner identities. Isolated targets
// need a pre-provisioned synthetic operator and their own signing key.
export async function sessionDatabase() {
  if (process.env.VERCEL_ENV !== 'production' &&
      (process.env.VERCEL_ENV !== 'preview' || (process.env.JWT_SECRET || '').length < 32)) {
    throw Error('ISOLATED_SIGNING_KEY_REQUIRED');
  }
  const db = requestDatabase();
  if (process.env.VERCEL_ENV === 'production') await ensureTursoAdminSchema(db);
  return db;
}
