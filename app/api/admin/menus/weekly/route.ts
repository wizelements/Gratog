import { NextRequest, NextResponse } from 'next/server';
import { AdminAuthError, requireAdminSession, validateCsrfToken } from '@/lib/auth/unified-admin';
import { connectToDatabase } from '@/lib/db-optimized';
import { tursoPreviewSelected } from '@/lib/checkout/turso-preview-runtime.mjs';
import { getCatalogBeforeWeeklySelection } from '@/lib/storefront-products';
import { loadWeeklyPicks } from '@/lib/menus/weekly-catalog';
import { publication, publishWeek, weeklyEditor, WeeklyConflict } from '@/lib/menus/weekly-publish';

export const dynamic = 'force-dynamic';
const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (error: string, status: number) => reply({ success: false, error }, status);

async function handle(request: NextRequest) {
  try {
    const actor = await requireAdminSession(request);
    if (!['admin', 'super_admin'].includes(actor.role)) return fail('Administrator access required.', 403);
    if (tursoPreviewSelected()) return fail('Weekly publication is not enabled for this database.', 503);
    let input;
    if (request.method === 'POST') {
      if (!validateCsrfToken(request)) return fail('Refresh to renew your session.', 403);
      const parsed = publication.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return fail('Review the week and selected products.', 400);
      input = parsed.data;
    }
    const { db, client } = await connectToDatabase();
    const snapshot = await getCatalogBeforeWeeklySelection();
    const eligible = snapshot.source === 'unified_storefront' ? await loadWeeklyPicks(db, snapshot.products) : [];
    if (input) {
      const revision = await publishWeek(db, client, actor.id, input, eligible);
      return reply({ success: true, revision });
    }
    return reply({ success: true, ...await weeklyEditor(db, eligible) });
  } catch (err) {
    if (err instanceof AdminAuthError) return fail(err.message, err.statusCode);
    if (err instanceof WeeklyConflict) return fail(err.message, 409);
    return fail('Could not verify the menu. Reload to check the latest revision.', 503);
  }
}

export const GET = handle;
export const POST = handle;
