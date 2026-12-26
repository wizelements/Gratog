import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@libsql/client/web';
import { previewBinding } from '@/lib/commerce/preview-binding.mjs';
import { verifyAdminToken } from '@/lib/admin-session';

let edgeTurso: { url: string; authToken: string; client: ReturnType<typeof createClient> } | null = null;

const PUBLIC_ADMIN_ROUTES = ['/admin/login', '/admin/forgot-password', '/admin/reset-password'];
const PUBLIC_ADMIN_API_ROUTES = [
  '/api/admin/auth/login', '/api/admin/auth/logout', '/api/admin/auth/reset-password',
];
const isPublic = (path: string) => [...PUBLIC_ADMIN_ROUTES, ...PUBLIC_ADMIN_API_ROUTES]
  .some(entry => path === entry || path.startsWith(entry + '/'));

// Restrict staging operators to the surfaces using the same isolated store.
// Existing production authorization and role checks still apply.
const previewPaths = new Set([
  '/admin/nonmarket-orders', '/admin/messages',
  '/admin/menus', '/api/admin/menus', '/api/admin/menus/diagnostics',
  '/api/admin/auth/me', '/api/admin/auth/csrf', '/api/admin/auth/change-password',
  '/api/admin/nonmarket-order-requests', '/api/admin/contact-messages',
]);

function deny(request: NextRequest): NextResponse {
  if (request.nextUrl.pathname.startsWith('/api/admin')) {
    return NextResponse.json({ success: false, error: 'Unauthorized', code: 'ADMIN_AUTH_REQUIRED' }, { status: 401 });
  }
  const loginUrl = new URL('/admin/login', request.url);
  loginUrl.searchParams.set('redirect', request.nextUrl.pathname);
  return NextResponse.redirect(loginUrl);
}

// All protected admin requests are bound to Turso's current session epoch.
// A signed but revoked JWT, missing database, or inaccessible Turso fails closed.
export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (!path.startsWith('/admin') && !path.startsWith('/api/admin')) return NextResponse.next();
  if (isPublic(path)) return NextResponse.next();

  if (process.env.VERCEL_ENV === 'preview') {
    if (path === '/admin') return NextResponse.redirect(new URL('/admin/nonmarket-orders', request.url));
    if (!previewPaths.has(path)) return deny(request);
  }
  const token = request.cookies.get('admin_token')?.value;
  const session = token ? await verifyAdminToken(token) : null;
  if (!session?.id || !session.sessionVersion) return deny(request);

  try {
    const production = process.env.VERCEL_ENV === 'production';
    if (!production && (process.env.JWT_SECRET || '').length < 32) return deny(request);
    const { url, authToken } = production
      ? { url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN }
      : previewBinding();
    if (!url || !authToken || !/^(libsql|https):\/\//.test(url) ||
        (production && /staging|preview|migration-cert|sandbox/i.test(url))) return deny(request);
    if (edgeTurso && (edgeTurso.url !== url || edgeTurso.authToken !== authToken)) return deny(request);
    edgeTurso ??= { url, authToken, client: createClient({ url, authToken }) };
    const db = edgeTurso.client;
    const rs = await db.execute({
      sql: 'SELECT id FROM tog_admin_users WHERE id=? AND email=? AND role=? AND is_active=1 AND session_version=? LIMIT 1',
      args: [session.id, session.email, session.role, session.sessionVersion]
    });
    if (rs.rows.length !== 1) return deny(request);
    return NextResponse.next();
  } catch {
    return deny(request);
  }
}
export const config = { matcher: ['/admin/:path*', '/api/admin/:path*'] };
