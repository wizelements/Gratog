import { NextResponse } from 'next/server';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { PRODUCTS } from '@/data/products';
import { getActiveMarketPickups } from '@/data/markets';
import { publicMenus } from '@/lib/menus/published-menus.mjs';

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
 * List current and previously published, unchanged archived menus.
 * A draft stays private even if the owner archives it.
 */
export async function GET() {
  try {
    const menus = await publicMenus(requestDatabase(), PRODUCTS, getActiveMarketPickups(), true);

    return NextResponse.json(
      {
        success: true,
        menus,
        count: menus.length,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch {

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch menus',
        menus: [],
        count: 0,
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}
