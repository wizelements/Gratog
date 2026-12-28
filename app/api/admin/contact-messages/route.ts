export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-session';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { ensureTursoAdminSchema, verifyAdminInTurso } from '@/lib/auth/turso-admin-store.mjs';
import { ensureContactInbox, listContactMessages } from '@/lib/contact/turso-inbox.mjs';

const headers = { 'Cache-Control': 'no-store' };
export async function GET(request: NextRequest) {
  try {
    const claim = await getAdminSession(request);
    if (!claim) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401, headers });
    const db = requestDatabase();
    if (process.env.VERCEL_ENV === 'production') await ensureTursoAdminSchema(db);
    const admin = await verifyAdminInTurso(db, claim);
    if (!admin || !['admin', 'super_admin'].includes(String(admin.role))) return NextResponse.json({ success: false, error: 'Session expired' }, { status: 401, headers });
    await ensureContactInbox(db);
    const at = request.nextUrl.searchParams.get('beforeAt');
    const id = request.nextUrl.searchParams.get('beforeId');
    if ((at === null) !== (id === null) || (at !== null && (!/^\d+$/.test(at) || !Number.isSafeInteger(Number(at)) || !/^[0-9a-f-]{36}$/i.test(id || '')))) {
      return NextResponse.json({ success: false, error: 'Invalid page.' }, { status: 400, headers });
    }
    return NextResponse.json({ success: true, messages: await listContactMessages(db, 100, at === null ? null : { at: Number(at), id: id! }) }, { headers });
  } catch {
    return NextResponse.json({ success: false, error: 'Messages are temporarily unavailable.' }, { status: 503, headers });
  }
}
