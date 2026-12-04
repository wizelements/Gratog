/**
 * Canonical Square variation admission. A storefront slug, marketing name,
 * Square item ID, or ad-hoc order line is not a Square ITEM_VARIATION.
 * The upstream object must be retrieved freshly from Square, not copied
 * from a cached browser catalog or client-supplied payment request.
 */
export interface SquareCheckoutLine {
  catalogObjectId: string;
  name: string;
  quantity: string;
  priceCents: number;
}

export function canonicalVariationId(item: Record<string, any>): string | null {
  const candidates = [
    item.catalogObjectId,
    item.variationId,
    item.squareVariationId,
    item.squareData?.variationId,
  ].filter((value): value is string => typeof value === 'string' && value.length > 0);
  if (candidates.length === 0 || new Set(candidates).size !== 1) return null;
  const id = candidates[0];
  return /^[A-Z0-9]{20,}$/i.test(id) ? id : null;
}

function visibleAtLocation(object: Record<string, any>, locationId: string): boolean {
  if (object.present_at_all_locations === true) {
    return !Array.isArray(object.absent_at_location_ids) ||
      !object.absent_at_location_ids.includes(locationId);
  }
  return Array.isArray(object.present_at_location_ids) &&
    object.present_at_location_ids.includes(locationId);
}

export function certifyCanonicalSquareVariation(args: {
  item: Record<string, any>;
  catalogObject: Record<string, any> | undefined;
  mappedSquareItem: Record<string, any> | undefined;
  locationId: string;
}): { valid: true; line: SquareCheckoutLine } | { valid: false; code: string } {
  const { item, catalogObject: obj, mappedSquareItem: parent, locationId } = args;
  const id = canonicalVariationId(item);
  if (!id) return { valid: false, code: 'CANONICAL_VARIATION_ID_MISSING_OR_CONFLICTING' };
  if (!obj || obj.type !== 'ITEM_VARIATION' || obj.id !== id || obj.is_deleted === true) {
    return { valid: false, code: 'SQUARE_VARIATION_NOT_ACTIVE' };
  }
  const parentId = obj.item_variation_data?.item_id;
  if (!parent || !parentId || parent.id !== parentId || parent.is_deleted === true ||
      !Array.isArray(parent.variations) ||
      parent.variations.filter((v: any) => v.id === id).length !== 1) {
    return { valid: false, code: 'SQUARE_CANONICAL_PARENT_NOT_CONFIRMED' };
  }
  if (!locationId || !visibleAtLocation(obj, locationId) ||
      !visibleAtLocation(parent, locationId)) {
    return { valid: false, code: 'SQUARE_VARIATION_LOCATION_UNAVAILABLE' };
  }
  const quantity = Number(item.quantity);
  const expectedCents = Number.isSafeInteger(item.priceCents)
    ? item.priceCents : Math.round(Number(item.price) * 100);
  const providerMoney = obj.item_variation_data?.price_money;
  if (!Number.isSafeInteger(quantity) || quantity < 1 ||
      !Number.isSafeInteger(expectedCents) || expectedCents < 1 ||
      obj.item_variation_data?.pricing_type === 'VARIABLE_PRICING' ||
      providerMoney?.currency !== 'USD' ||
      !Number.isSafeInteger(providerMoney?.amount) ||
      providerMoney.amount !== expectedCents) {
    return { valid: false, code: 'SQUARE_VARIATION_PRICE_OR_QUANTITY_MISMATCH' };
  }
  return {
    valid: true,
    line: {
      catalogObjectId: id,
      name: String(item.name || parent.name || 'Product').slice(0, 255),
      quantity: String(quantity),
      priceCents: expectedCents,
    },
  };
}
