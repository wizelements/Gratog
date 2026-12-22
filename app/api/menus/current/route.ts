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
 * GET /api/menus/current
 * Public: return the current active menu
 */
export async function GET() {
  try {
    const menu = (await publicMenus(requestDatabase(), PRODUCTS, getActiveMarketPickups()))[0] || null;

    return NextResponse.json(
      {
        success: true,
        menu,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch {

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch current menu',
        menu: null,
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}
