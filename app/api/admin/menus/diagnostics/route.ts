export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-session';
import { verifyAdminInTurso } from '@/lib/auth/turso-admin-store.mjs';
import { readSquareLiveInventory } from '@/lib/square-live-inventory';
import { squareReferences } from '@/lib/menus/square-references.mjs';
import { getActiveMarketPickups } from '@/data/markets';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { getSquareClient } from '@/lib/square';
import { PRODUCTS } from '@/data/products';
import { approvedUnitPriceCents } from '@/lib/merchant-pricing';
import { readCurrentWeeklyMenu, mapWeeklyProductRefs } from '@/lib/menus/current-turso.mjs';
import { diagnoseWeeklyProducts } from '@/lib/menus/weekly-diagnostics.mjs';

const headers = { 'Cache-Control': 'no-store' };
export async function GET(request: NextRequest) {
  try {
    const claim = await getAdminSession(request);
    if (!claim) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401, headers });
    const db = requestDatabase();
    if (!(await verifyAdminInTurso(db, claim))) return NextResponse.json({ success: false, error: 'Session expired' }, { status: 401, headers });
    const result = await readCurrentWeeklyMenu(db);
    if (!result.menu || result.status !== 'active') return NextResponse.json({ success: true, status: result.status, items: [] }, { headers });
    if (result.menu.marketId && !getActiveMarketPickups().some(market => market.id===result.menu?.marketSlug)) {
      return NextResponse.json({success:true,status:'mapping_invalid',issues:['Market does not match an active website pickup.'],items:[]},{headers});
    }
    const mapping = mapWeeklyProductRefs(result.menu.productRefs, PRODUCTS);
    if (mapping.status !== 'mapped') return NextResponse.json({ success: true, status: 'mapping_invalid', issues: mapping.issues, items: [] }, { headers });
    let items: any[] = [], squareStatus = 'unavailable';
    try {
      const squareEnvironment = process.env.SQUARE_ENVIRONMENT;
      if ((process.env.VERCEL_ENV === 'production' && squareEnvironment !== 'production') ||
          (process.env.VERCEL_ENV !== 'production' && squareEnvironment !== 'sandbox')) throw Error('SQUARE_ENVIRONMENT_UNVERIFIED');
      const page = await getSquareClient().catalog.list({ types: 'ITEM' });
      const objects: any[] = [];
      for await (const object of page) {
        objects.push(object);
        if (objects.length > 5000) throw Error('CATALOG_LIMIT');
      }
      const identity = squareEnvironment==='production' ? squareReferences : {};
      const ids = Object.values(identity).flatMap((item:any)=>Object.keys(item.variations));
      const counts = ids.length ? await readSquareLiveInventory(ids).catch(()=>new Map()) : new Map();
      items = diagnoseWeeklyProducts(mapping.products, objects, process.env.SQUARE_LOCATION_ID || '', approvedUnitPriceCents, identity, counts);
      squareStatus = squareEnvironment || 'unavailable';
    } catch { /* Never classify an incomplete provider read as missing items. */ }
    return NextResponse.json({ success: true, status: 'active', menu: result.menu,
      squareStatus, items }, { headers });
  } catch {
    return NextResponse.json({ success: false, error: 'Weekly diagnostics unavailable.' }, { status: 503, headers });
  }
}
