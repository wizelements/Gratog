export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { getAdminSession } from '@/lib/admin-session';
import { verifyAdminInTurso } from '@/lib/auth/turso-admin-store.mjs';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { PRODUCTS } from '@/data/products';
import { getActiveMarketPickups } from '@/data/markets';
import { listWeeklyMenus, listWeeklyMarkets, saveWeeklyMenu, changeWeeklyPublication, WeeklyMenuError } from '@/lib/menus/turso-maintenance.mjs';

const headers = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers });
async function authorize(request: NextRequest, mutation = false) {
  const claim = await getAdminSession(request);
  if (!claim) return null;
  const db = requestDatabase();
  const admin = await verifyAdminInTurso(db, claim);
  if (!admin) return null;
  if (mutation) {
    const cookie = request.cookies.get('admin_csrf')?.value || '';
    const header = request.headers.get('x-csrf-token') || '';
    if (!/^[0-9a-f]{64}$/i.test(cookie) || !/^[0-9a-f]{64}$/i.test(header) ||
        !timingSafeEqual(Buffer.from(cookie), Buffer.from(header))) throw new WeeklyMenuError('CSRF_INVALID', 403);
  }
  return { db, actor: String(admin.id) };
}
async function input(request: NextRequest, versionRequired = false) {
  let body;
  try { body=await request.json(); } catch { throw new WeeklyMenuError('INVALID_JSON',400); }
  if (!body || typeof body!=='object' || Array.isArray(body)) throw new WeeklyMenuError('INVALID_MENU',422);
  if ((versionRequired || body.action) && (typeof body.menuId!=='string' || !body.menuId.trim() ||
      typeof body.expectedUpdatedAt!=='string' || !body.expectedUpdatedAt)) throw new WeeklyMenuError('MENU_VERSION_REQUIRED',409);
  return body;
}
function errorResponse(error: unknown) {
  if (error instanceof WeeklyMenuError) return fail(error.code, error.status);
  return fail('Menu service is temporarily unavailable.', 503);
}
export async function GET(request: NextRequest) {
  try {
    const context = await authorize(request);
    if (!context) return fail('Not authenticated', 401);
    const [menus, markets] = await Promise.all([listWeeklyMenus(context.db), listWeeklyMarkets(context.db)]);
    return NextResponse.json({ success: true, menus, markets, count: menus.length }, { headers });
  } catch (error) { return errorResponse(error); }
}
export async function POST(request: NextRequest) {
  try {
    const context = await authorize(request, true);
    if (!context) return fail('Not authenticated', 401);
    const body = await input(request);
    if (body.action) {
      const action = body.action === 'setActive' ? 'publish' : body.action;
      const menu = await changeWeeklyPublication(context.db, body.menuId, body.expectedUpdatedAt, action, PRODUCTS, context.actor,
        new Date(), getActiveMarketPickups().map(market => market.id));
      return NextResponse.json({ success: true, menu }, { headers });
    }
    if (body.isActive === true || body.isArchived === true) return fail('Create a draft first, then explicitly publish it.', 422);
    const menu = await saveWeeklyMenu(context.db, body, PRODUCTS, context.actor);
    return NextResponse.json({ success: true, menu }, { status: 201, headers });
  } catch (error) { return errorResponse(error); }
}
export async function PUT(request: NextRequest) {
  try {
    const context = await authorize(request, true);
    if (!context) return fail('Not authenticated', 401);
    const body = await input(request, true);
    const menu = await saveWeeklyMenu(context.db, body, PRODUCTS, context.actor, body.menuId, body.expectedUpdatedAt);
    return NextResponse.json({ success: true, menu }, { headers });
  } catch (error) { return errorResponse(error); }
}
export async function DELETE(request: NextRequest) {
  try {
    const context = await authorize(request, true);
    if (!context) return fail('Not authenticated', 401);
    const body = await input(request, true);
    const menu = await changeWeeklyPublication(context.db, body.menuId, body.expectedUpdatedAt, 'archive', PRODUCTS, context.actor);
    return NextResponse.json({ success: true, menu, message: 'Menu archived; history preserved.' }, { headers });
  } catch (error) { return errorResponse(error); }
}
