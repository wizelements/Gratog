/** Recognize the curated inactive record even when a live Square item is merged into it. */
export function isArchivedProduct(product) {
  if (!product) return false;
  const archivedTitle = String(product.seoTitle || '').split('|', 1)[0].trim().toLowerCase() === 'archived product';
  const curatedInactive = product.category === 'inactive' &&
    (product.weeklyStatus === 'inactive' || product.inventoryStatus === 'inactive');
  return product.squareIsArchived === true || product.isArchived === true ||
    product.is_archived === true || curatedInactive || archivedTitle;
}

/** Keep request-only items from presenting sizes that the request form cannot carry. */
export function canSelectOrderVariant(product) {
  const preorder = Boolean(product?.isPreorder || product?.preorderOnly);
  const outOfStock = product?.stock != null && Number(product.stock) <= 0 && !preorder;
  const marketOnly = preorder || product?.marketPickupOnly || product?.marketExclusive ||
    product?.fulfillmentType === 'market_pickup' || product?.fulfillmentType === 'market_pickup_only';
  return Boolean(product) && !isArchivedProduct(product) && product.checkoutReady !== false && !outOfStock && !marketOnly;
}

export function initialRequestFulfillment(value) {
  return value === 'delivery' || value === 'shipping' ? value : 'pickup';
}

