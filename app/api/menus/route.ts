import { NextResponse } from 'next/server';
import { readPublicSelection } from '@/lib/menus/read-public-selection';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

/**
 * GET /api/menus
 * Public: only the current validated selection. Archives lack proof of publication.
 * Inactive, unarchived menus remain private admin drafts.
 */
export async function GET() {
  try {
    const current = await readPublicSelection();
    const menus = current ? [current.menu] : [];

    return NextResponse.json(
      {
        success: true,
        menus,
        count: menus.length,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    logger.error('API', 'Public menus fetch error', error);

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch menus',
        menus: [],
        count: 0,
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
