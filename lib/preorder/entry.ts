import { getActiveMarketPickups } from '@/data/markets';
import { readRequestLink, requestProductKey } from '@/lib/commerce/request-options';
import { approvedUnitPriceCents } from '@/lib/merchant-pricing';
import { hasPositiveCheckoutStock, sizeInquiryHref } from '@/lib/request-handoff.mjs';

type EntryParams = Record<string, string | string[] | undefined>;

// A product-only link can open the market cart. That cart has no size picker,
// so a specific option or price must go to a question before the cart mounts.
export function preorderEntryReview(values: EntryParams) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) value.forEach(item => query.append(key, item));
    else if (typeof value === 'string') query.append(key, value);
  }
  const product = query.getAll('product');
  const markets = [...query.getAll('market'), ...query.getAll('marketId'), ...query.getAll('marketLocationId')];
  const slug = product.length === 1 && /^[\w.-]{1,120}$/.test(product[0]) ? requestProductKey(product[0]) : '';
  const market = markets.length === 1 && /^[\w.-]{1,100}$/.test(markets[0]) ? markets[0] : '';
  const marketUnavailable = Boolean(market && !getActiveMarketPickups().some(item => item.id === market));
  const link = readRequestLink(query, slug);
  const method = query.get('fulfillment');
  const ambiguous = link.ambiguous || (product.length > 0 && !slug) || (markets.length > 0 && !market);
  if (!ambiguous && !marketUnavailable && !link.carriesSize && !link.carriesPrice &&
      (!method || method === 'pickup')) return null;

  // Do not forward arbitrary fields or select the first of conflicting values.
  return {
    ambiguous,
    marketUnavailable,
    choices: !ambiguous && !market && (!method || method === 'pickup') && (link.carriesSize || link.carriesPrice)
      ? getActiveMarketPickups().map(item => ({
          id:item.id, name:item.shortName || item.name,
          href:sizeInquiryHref(slug,link.selection,link.displayed,item.id,null),
        }))
      : [],
    href: sizeInquiryHref(slug, ambiguous ? null : link.selection, ambiguous ? null : link.displayed,
      market, ambiguous ? null : method),
  };
}

type Price = { price?: number; priceCents?: number; isDeleted?: boolean; is_deleted?: boolean; stock?: number; inventoryVerified?: boolean };
type ProductOption = Price & {id: string; name: string; available?: boolean; soldOut?: boolean; isArchived?: boolean };
type LinkedProduct = Price & {
  variations?: ProductOption[]; variationId?: string; catalogObjectId?: string; size?: string;
  checkoutReady?: boolean; id?: string; slug?: string;
};

// This market cart is keyed by product, so it cannot restore or represent
// multiple options. Never silently join one option's ID to another's quote.
export function hasOneMarketOption(product: LinkedProduct) {
  if (product.isDeleted || product.is_deleted || product.checkoutReady !== true || !Array.isArray(product.variations) ||
      product.variations.length !== 1) return false;
  const option = product.variations[0];
  if (!option || typeof option.id !== 'string' || !option.id.trim() ||
      typeof option.name !== 'string' || !option.name.trim() ||
      option.available === false || option.soldOut || option.isArchived || option.isDeleted || option.is_deleted ||
      [product.variationId, product.catalogObjectId].some(id => id != null && id !== option.id)) return false;
  const normalize = (s:string) => s.toLowerCase().replace(/\s+/g,'');
  if (product.size != null && (typeof product.size !== 'string' || normalize(product.size) !== normalize(option.name))) return false;
  const cents = (row: Price) => {
    const price = row.price == null ? row.priceCents : Math.round(row.price * 100);
    if (!price || !Number.isSafeInteger(price) || price <= 0 || (row.priceCents != null && price !== row.priceCents)) return null;
    return row.price != null && price / 100 !== row.price ? null : price;
  };
  const listed = cents(product);
  const approved = approvedUnitPriceCents(product);
  return listed !== null && listed === cents(option) && (approved === null || listed === approved) &&
    hasPositiveCheckoutStock(product);
}
