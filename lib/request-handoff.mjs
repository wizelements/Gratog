/** Keep request-only items from presenting sizes that the request form cannot carry. */
export function canSelectOrderVariant(product) {
  const preorder = Boolean(product?.isPreorder || product?.preorderOnly);
  const outOfStock = product?.stock != null && Number(product.stock) <= 0 && !preorder;
  const marketOnly = preorder || product?.marketPickupOnly || product?.marketExclusive ||
    product?.fulfillmentType === 'market_pickup' || product?.fulfillmentType === 'market_pickup_only';
  return Boolean(product) && product.checkoutReady !== false && !outOfStock && !marketOnly;
}

export function initialRequestFulfillment(value) {
  return value === 'delivery' || value === 'shipping' ? value : 'pickup';
}
