import { getActiveMarketPickups } from '@/data/markets';
import { getWeeklyMenuProducts } from '@/data/weeklyMenu';
import { getPublicMenus } from './repository';
import { publishedSelection } from './public-selection';

export async function readPublicSelection() {
  return publishedSelection(await getPublicMenus(), getWeeklyMenuProducts('all'), getActiveMarketPickups());
}
