// Shared by the Edge session check and the Node routes. Match the exact
// certification target verified in the original Turso preview and Vercel.
// This is a server-side host identifier. Credentials stay in the provider.
export const certificationUrl = 'libsql://gratog-migration-cert-20261018-swatkins.aws-us-east-1.turso.io';

export function previewBinding(env = process.env) {
  const url = env.TURSO_STAGING_DATABASE_URL;
  const authToken = env.TURSO_STAGING_AUTH_TOKEN;
  if (env.VERCEL_ENV !== 'preview' || env.DATABASE_PROVIDER !== 'turso' ||
      (url !== certificationUrl && url !== certificationUrl + '/') ||
      !authToken || env.SQUARE_ENVIRONMENT !== 'sandbox' || env.SQUARE_MOCK_MODE === 'true' ||
      env.TURSO_DATABASE_URL || env.TURSO_AUTH_TOKEN || env.MONGODB_URI || env.MONGO_URL ||
      env.TOG_DISPOSABLE_REQUEST_DB) {
    throw Error('ISOLATED_TURSO_REQUIRED');
  }
  return { url, authToken };
}
