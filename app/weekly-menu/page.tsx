export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Weekly Menu | Taste of Gratitude Farmers Market Pickup',
  description: 'Get the fresh weekly sea moss gels, lemonades, refreshers, and shots menu for Atlanta farmers market pickup. Drop your email to get the menu before market day.',
  alternates: { canonical: '/weekly-menu' },
};

import WeeklyMenuPage from '@/components/weekly-menu/WeeklyMenuPage';
import { getActiveMarketPickups } from '@/data/markets';
import { currentLineup } from '@/lib/menus/weekly-read';
import { buildWeeklyMenu } from '@/data/weeklyMenu';
import { getCurrentWeekRange } from '@/lib/menus/week-utils';

export default async function WeeklyMenuLandingPage() {
  const markets = getActiveMarketPickups();
  const weeklyProducts = await currentLineup().catch(() => []);
  const { weekStart, weekEnd } = getCurrentWeekRange();
  const weeklyMenu = buildWeeklyMenu(weekStart, weekEnd);

  return (
    <WeeklyMenuPage
      markets={markets}
      weeklyProducts={weeklyProducts}
      weeklyMenu={weeklyMenu}
    />
  );
}
