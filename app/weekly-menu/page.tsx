import { SERENBE_PICKUP } from '@/data/serenbe-pickup';
import Link from 'next/link';
import WeeklyMenuPage from '@/components/weekly-menu/WeeklyMenuPage';
import { PRODUCTS } from '@/data/products';
import { getActiveMarketPickups } from '@/data/markets';
import { sizeInquiryHref } from '@/lib/request-handoff.mjs';
import { formatWeekRange, getWeeklyMenuProducts } from '@/data/weeklyMenu';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { readCurrentWeeklyMenu, mapWeeklyProductRefs } from '@/lib/menus/current-turso.mjs';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const metadata = {
  title: 'Weekly Menu | Taste of Gratitude Farmers Market Pickup',
  description: 'Explore the weekly Taste of Gratitude market menu and ask about current availability.',
  alternates: { canonical: '/weekly-menu' },
};

export default async function WeeklyMenuLandingPage() {
  let result;
  try { result = await readCurrentWeeklyMenu(requestDatabase()); }
  catch { result = { status: 'unavailable', menu: null }; }
  const menu = result.menu;
  const mapped = menu && result.status === 'active'
    ? mapWeeklyProductRefs(menu.productRefs, PRODUCTS)
    : { status: 'invalid', products: [] };
  const activeMarkets = getActiveMarketPickups();
  const markets = menu && result.status === 'active'
    ? activeMarkets.filter(market => !menu.marketId || market.id === menu.marketSlug)
    : [];
  if (!menu || result.status !== 'active' || mapped.status !== 'mapped' || (menu.marketId && markets.length !== 1)) {
    return <main className="mx-auto max-w-3xl space-y-5 px-5 py-16">
      <h1 className="text-3xl font-semibold">The weekly menu is being confirmed</h1>
      <p>{SERENBE_PICKUP}</p>
      <p>Ask about a flavor or the next market. We’ll confirm availability and price before any payment.</p>
      <h2 className="text-xl font-semibold">Market favorites</h2>
      <p>Ask about a favorite while we confirm the selection. No stock is held.</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {getWeeklyMenuProducts().map(product => (
          <li key={product.id}>
            {product.soldOut || product.weeklyStatus === 'sold_out' || product.inventoryStatus === 'sold_out'
              ? <span>{product.name} · Sold out</span>
              : <Link className="inline-block py-3 underline" href={sizeInquiryHref(
                  product.slug || product.id, undefined, Math.round(product.price * 100), 'serenbe', undefined
                )}>Ask about {product.name}</Link>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-4">
        <Link className="inline-block rounded-full bg-emerald-800 px-6 py-3 font-semibold text-white" href="/contact?request=market-preorder&market=serenbe#send-message">Ask about market availability</Link>
        <Link className="font-semibold underline" href="/order-request">Request pickup or delivery</Link>
      </div>
    </main>;
  }
  return <WeeklyMenuPage
    markets={markets.map(({id,name,shortName}) => ({ id, name, shortName }))}
    weeklyProducts={mapped.products}
    title={menu.title}
    dateRange={formatWeekRange(menu.weekStart, menu.weekEnd)}
  />;
}
