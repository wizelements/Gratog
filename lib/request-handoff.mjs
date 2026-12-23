/** Recognize the curated inactive record even when a live Square item is merged into it. */
export function isArchivedProduct(product) {
  if (!product) return false;
  const archivedTitle = String(product.seoTitle || '').split('|', 1)[0].trim().toLowerCase() === 'archived product';
  const curatedInactive = product.category === 'inactive' &&
    (product.weeklyStatus === 'inactive' || product.inventoryStatus === 'inactive');
  return product.squareIsArchived === true || product.isArchived === true ||
    product.is_archived === true || curatedInactive || archivedTitle;
}

/** Require the inventory verification and checkout signals as well as a positive count. */
export function hasPositiveCheckoutStock(product) {
  if (!product || isArchivedProduct(product) || product.checkoutReady !== true ||
      product.inventoryVerified !== true || product.soldOut === true || product.inStock === false) return false;
  const inventoryStatus = String(product.inventoryStatus || '').trim().toLowerCase();
  const availability = String(product.availability || '').trim().toLowerCase();
  const blocked = ['inactive', 'sold_out', 'out_of_stock', 'unavailable', 'unverified', 'unknown'];
  if (blocked.includes(inventoryStatus) || blocked.includes(availability)) return false;
  if ((typeof product.stock !== 'number' && typeof product.stock !== 'string') ||
      (typeof product.stock === 'string' && !product.stock.trim()) ||
      typeof product.stock === 'boolean') return false;
  const stock = Number(product.stock);
  if (!Number.isFinite(stock) || stock <= 0) return false;
  // Parent inventory does not prove that a specific option is available. Until
  // every listed option has its own verified positive count, take the no-charge path.
  if (Array.isArray(product.variations) && product.variations.length > 0) {
    return product.variations.every(variation => hasPositiveCheckoutStock({
      ...variation,
      checkoutReady: product.checkoutReady,
      inventoryVerified: variation.inventoryVerified,
      variations: undefined,
    }));
  }
  return true;
}

export function marketPreorderHref(productKey) {
  const key = encodeURIComponent(productKey || 'product_detail');
  return `/preorder?product=${key}&utm_source=product_${key}&utm_campaign=weekly_menu_drop`;
}

export function marketContactHref(productKey, marketKey) {
  const params = new URLSearchParams({ request: 'market-preorder' });
  if (productKey) params.set('product', productKey);
  if (marketKey) params.set('market', marketKey);
  return `/contact?${params.toString()}#send-message`;
}

// Match the approved merchant spelling in the editable text only.
function inquiryName(name) {
  return name === 'Supplemint' ? 'SuppleMint' : name;
}

export function catalogAvailabilityLabel(product) {
  if (isArchivedProduct(product)) return 'Archived';
  if (product?.soldOut || product?.inventoryStatus === 'sold_out' ||
      product?.weeklyStatus === 'sold_out') return 'Sold out';
  if (product?.isPreorder || product?.preorderOnly || product?.marketPickupOnly ||
      product?.marketExclusive || ['market_pickup', 'market_pickup_only'].includes(product?.fulfillmentType)) {
    return 'Ask about market pickup';
  }
  return hasPositiveCheckoutStock(product) ? null : 'Check availability';
}

export function marketContactMessage(productName, marketName) {
  const product = productName ? ` for ${inquiryName(productName)}` : '';
  const market = marketName ? ` at ${marketName}` : ' at the market';
  return `Hi! Could you tell me about availability${product}${market}? Please confirm the details and price. Thank you!`;
}

/** Keep request-only items from presenting sizes that the request form cannot carry. */
export function canSelectOrderVariant(product) {
  const preorder = Boolean(product?.isPreorder || product?.preorderOnly);
  const marketOnly = preorder || product?.marketPickupOnly || product?.marketExclusive ||
    product?.fulfillmentType === 'market_pickup' || product?.fulfillmentType === 'market_pickup_only';
  return hasPositiveCheckoutStock(product) && !marketOnly;
}

export function initialRequestFulfillment(value) {
  return value === 'delivery' || value === 'shipping' ? value : 'pickup';
}


// Carry only passive inquiry details. Nothing from these parameters authorizes
// a price, variation, pickup, hold, or payment.
export function sizeInquiryHref(productKey, size, cents, marketKey, fulfillment) {
  const params = new URLSearchParams({ request: marketKey ? 'market-preorder' : 'product-size' });
  if (productKey) params.set('product',String(productKey).slice(0,120));
  if (marketKey) params.set('market',String(marketKey).slice(0,100));
  if (typeof size==='string' && /^[a-zA-Z0-9 ._-]{1,48}$/.test(size.trim())) params.set('size',size.trim());
  if (Number.isSafeInteger(cents) && cents>0 && cents<1000000) params.set('seenCents',String(cents));
  if (fulfillment==='delivery' || fulfillment==='shipping') params.set('fulfillment',fulfillment);
  return '/contact?'+params.toString()+'#send-message';
}

export function sizeInquiryText(params, productName, marketName) {
  const value = String(params.get('size') || '').trim();
  const size = /^[a-zA-Z0-9 ._-]{1,48}$/.test(value) ? value.replace(/^(\d+(?:\.\d+)?)\s*oz$/i,'$1 oz') : '';
  const cents = Number(params.get('seenCents'));
  const estimate = Number.isSafeInteger(cents) && cents>0 && cents<1000000
    ? ' I saw $'+(cents/100).toFixed(2)+' per item. Please confirm the current price.' : '';
  const method = params.get('fulfillment');
  const where = marketName ? ' at '+marketName : method==='delivery' ? ' for delivery' : method==='shipping' ? ' for shipping' : '';
  return 'Hi! Could you confirm ' + (size ? 'availability for '+size : 'sizes and pricing for') +
    ' ' + (inquiryName(productName) || 'this flavor') + where + '?' + estimate + (params.get('market')==='serenbe'?' Which date and meeting point should I use for pickup during market hours?':'');
}

// Quote only the size and price that actually appeared on the originating card.
// The receiving page asks which market to inquire about before any cart can mount.
export function withMarketQuote(href, price, size) {
  const cents = Math.round(Number(price) * 100);
  const params = new URLSearchParams();
  if (typeof size === 'string' && /^[a-zA-Z0-9 ._-]{1,48}$/.test(size.trim())) {
    params.set('size',size.trim());
  }
  if (Number.isSafeInteger(cents) && cents>0 && cents<1000000) params.set('seenCents',String(cents));
  return params.toString() ? href + '&' + params.toString() : href;
}
