import type { Db } from 'mongodb';
import { extractSquareVisibilityFlags } from '@/lib/square-visibility';
import { approvedUnitPriceCents } from '@/lib/merchant-pricing';
import { isolatedSandboxPreviewEnabled, merchantCatalogScopeFilter } from '@/lib/catalog-environment';
import { getMerchantProductPhoto } from '@/lib/product-assets';
import { counterDrinks } from '@/lib/tasting-counter.mjs';
import { getCurrentWeekRange } from './week-utils';
import { pendingBliss, lineMatches, weeklySelection, type Pick, type WeeklyState } from './weekly-policy';

type Product = Record<string, any>;
const identifier = /^[A-Z0-9]{20,64}$/;
const ids = (row: Product) => [row.id, row.squareId, row.squareData?.itemId, row.squareData?.itemId ? undefined : row.squareData?.catalogObjectId].filter(Boolean);
const variants = (row: Product) => [
  row.variationId, row.squareVariationId, row.catalogObjectId, row.squareData?.variationId,
  row.squareData?.itemId ? row.squareData.catalogObjectId : undefined,
  ...(Array.isArray(row.variations) ? row.variations.flatMap((v: Product) => [v?.id, v?.variationId, v?.catalogObjectId]) : []),
].filter(Boolean);

export function eligibleWeeklyPicks(raw: Product[], storefront: Product[], location: string): Pick[] {
  if (!location) return [];
  return raw.flatMap((row): Pick[] => {
    const { id, slug, name } = row;
    const v = row.variations?.[0];
    const visibility = extractSquareVisibilityFlags(row, { locationId: location });
    if (!identifier.test(id) || id !== row.squareId || !identifier.test(v?.id) || v.id === id ||
        !Array.isArray(row.variations) || row.variations.length !== 1 ||
        !ids(row).every(value => value === id) || !variants(row).every(value => value === v.id) ||
        !/^[a-z0-9-]{1,100}$/.test(slug || '') || typeof name !== 'string' || !name.trim() ||
        row.isActive === false || row.isArchived || row.is_archived || row.squareData?.isArchived ||
        row.isDeleted || v.isDeleted || v.isArchived || row.activeWeeklyMenu === false ||
        visibility.shouldHideFromStorefront || !visibility.hasLocationPresenceMetadata ||
        visibility.squareAbsentAtLocationIds.includes(location) ||
        !(visibility.squarePresentAtAllLocations || visibility.squarePresentAtLocationIds.includes(location)) ||
        pendingBliss({ ...row, variationId: v.id })) return [];
    // Check the entire scoped catalog, even rows suppressed by storefront filtering.
    if (raw.some(other => other !== row && (other.slug === slug ||
        [...ids(other), ...variants(other)].some(key => key === id || key === v.id)))) return [];
    const matches = storefront.filter(p => p.id === id || p.slug === slug || p.variationId === v.id);
    const product = matches[0];
    if (matches.length !== 1 || product.id !== id || product.slug !== slug ||
        product.variationId !== v.id || !variants(product).every(key => key === v.id) ||
        !ids(product).every(key => key === id) || product.checkoutReady !== true ||
        product.inventoryVerified !== true || product.inStock !== true ||
        !Number.isSafeInteger(product.currentStock) || product.currentStock < 1) return [];
    const cents = v.priceCents;
    if (!Number.isSafeInteger(cents) || cents <= 0 || cents !== Math.round(product.price * 100) ||
        cents !== (approvedUnitPriceCents(row) ?? cents) || (row.priceCents != null && row.priceCents !== cents)) return [];
    const reference = counterDrinks.find(drink => drink.slug === slug || drink.itemId === id || drink.variationId === v.id);
    if (reference && (reference.slug !== slug || reference.itemId !== id || reference.variationId !== v.id)) return [];
    const image = getMerchantProductPhoto(slug) || row.image || row.images?.[0];
    if (typeof image !== 'string' || !/^(?:\/images\/|https:\/\/(?:[a-z0-9-]+\.)*(?:square\.site|squarecdn\.com|squareup\.com|editmysite\.com)\/)/i.test(image) ||
        /placeholder|default|unavailable/i.test(image)) return [];
    return [{ id, name, slug, variationId: v.id, priceCents: cents, location, image }];
  });
}

export async function loadWeeklyPicks(db: Db, products: Product[]) {
  const rows = await db.collection('unified_products').find(merchantCatalogScopeFilter()).toArray();
  const env = isolatedSandboxPreviewEnabled() ? 'sandbox' : 'production';
  return eligibleWeeklyPicks(rows, products, process.env.SQUARE_LOCATION_ID || '')
    .filter(item => rows.some(row => row.id === item.id && row._squareSyncEnv === env));
}

export function samePick(a: Pick, b: Pick) {
  return a.id === b.id && a.variationId === b.variationId && a.slug === b.slug &&
    a.priceCents === b.priceCents && a.image === b.image && a.name === b.name && a.location === b.location;
}

export async function applyWeeklyPolicy(db: Db, state: WeeklyState, products: Product[]) {
  if (!state.managed.length && !products.some(pendingBliss)) return products;
  const { weekStart } = getCurrentWeekRange();
  const eligible = state.managed.length ? await loadWeeklyPicks(db, products) : [];
  return products.map(product => {
    const pick = weeklySelection(state, product, weekStart);
    if (pick === undefined) return product;
    if (pick && lineMatches(pick, { ...product, priceCents: Math.round(product.price * 100) }) &&
        eligible.some(current => samePick(pick, current))) return { ...product, weeklyPick: true };
    return { ...product, inStock: false, checkoutReady: false, isPreorder: false, stock: null,
      currentStock: null, availability: 'unavailable', purchaseStatus: 'out_of_stock',
      weeklyUnavailable: true, checkoutUnavailableReason: 'Off this week’s menu. Check /weekly-menu for the current selection.' };
  });
}
