export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Weekly Menu | Taste of Gratitude Farmers Market Pickup',
  description: 'Explore market favorites and ask about this week’s flavors, prices and pickup options.',
  alternates: { canonical: '/weekly-menu' },
};

import WeeklyMenuPage from '@/components/weekly-menu/WeeklyMenuPage';
import { getActiveMarketPickups } from '@/data/markets';
import { getWeeklyMenuProducts } from '@/data/weeklyMenu';

export default async function WeeklyMenuLandingPage() {
  return (
    <WeeklyMenuPage
      markets={getActiveMarketPickups()}
      weeklyProducts={getWeeklyMenuProducts('all')}
    />
  );
}
