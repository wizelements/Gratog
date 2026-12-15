import { getStorefrontCatalogSnapshot } from '@/lib/storefront-products';
import { connectToDatabase } from '@/lib/db-optimized';
import { tursoPreviewSelected } from '@/lib/checkout/turso-preview-runtime.mjs';
import { getCurrentWeekRange } from './week-utils';
import { pendingBliss, readWeeklyState, weeklySelection } from './weekly-policy';
import { counterDrinks } from '@/lib/tasting-counter.mjs';

export async function currentLineup() {
  if (tursoPreviewSelected()) return [];
  const { db } = await connectToDatabase();
  const state = await readWeeklyState(db);
  const { weekStart } = getCurrentWeekRange();
  const week = state.weeks.find(w => w.start === weekStart);
  if (!week?.items.length) return [];
  const snapshot = await getStorefrontCatalogSnapshot();
  return week.items.flatMap(pick => {
    const row = snapshot.products.find((p: any) => p.id === pick.id && p.weeklyPick &&
      p.variationId === pick.variationId && Math.round(p.price * 100) === pick.priceCents);
    if (!row) return [];
    return [{ id: pick.id, slug: pick.slug, image: pick.image, name: pick.name,
      price: pick.priceCents / 100,
      sample: counterDrinks.find(d => d.itemId === pick.id && d.variationId === pick.variationId)?.sample }];
  });
}

// Resolve the original product before falling back to the legacy detail loader.
// A saved slug must never silently open a different weekly product.
export async function weeklyDetail(slug: string) {
  if (tursoPreviewSelected()) return undefined;
  if (pendingBliss({ id: slug, slug })) return null;
  const { db } = await connectToDatabase();
  const state = await readWeeklyState(db);
  const { weekStart } = getCurrentWeekRange();
  const identity = state.managed.find(entry => entry.slug === slug || entry.id === slug);
  if (!identity) return undefined;
  const pick = weeklySelection(state, identity, weekStart);
  if (!pick) return pick;
  const snapshot = await getStorefrontCatalogSnapshot();
  return snapshot.products.find((p: any) => p.id === pick.id && p.weeklyPick) ?? null;
}
