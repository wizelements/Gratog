import Link from 'next/link';
import WeeklyMenuPage from '@/components/weekly-menu/WeeklyMenuPage';
import { PRODUCTS } from '@/data/products';
import { getActiveMarketPickups } from '@/data/markets';
import { formatWeekRange } from '@/data/weeklyMenu';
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
      <p>Ask about a flavor or the next market. We’ll confirm availability and price before any payment.</p>
      <div className="flex flex-wrap items-center gap-4">
        <Link className="inline-block rounded-full bg-emerald-800 px-6 py-3 font-semibold text-white" href="/contact?request=market-preorder#send-message">Ask about market availability</Link>
        <Link className="font-semibold underline" href="/order-request">Request pickup or delivery</Link>
      </div>
    </main>;
  }
  const weeklyMenu = {
    title: menu.title,
    marketSlug: menu.marketSlug || undefined,
    weekStart: menu.weekStart,
    weekEnd: menu.weekEnd,
    dateRange: formatWeekRange(menu.weekStart, menu.weekEnd),
    preorderLanguage: 'Explore the selected flavors and ask us to confirm availability before ordering.',
    pickupLanguage: 'We’ll confirm the pickup options and price for your request.',
  };
  return <WeeklyMenuPage markets={markets} weeklyProducts={mapped.products} weeklyMenu={weeklyMenu} />;
}
