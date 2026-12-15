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
  if (!parent || !parentId || parent.item_data?.is_archived === true || parent.type !== 'ITEM' || parent.id !== parentId || parent.is_deleted === true ||
      !Array.isArray(parent.item_data?.variations) ||
      parent.item_data.variations.filter((v: any) => v.id === id).length !== 1) {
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
      name: String(item.name || parent.item_data?.name || 'Product').slice(0, 255),
      quantity: String(quantity),
      priceCents: expectedCents,
    },
  };
}

/** Independently read back the Square Order *before* card capture. */
export function verifyCanonicalSquareOrder(args: {
  squareOrder: Record<string, any> | undefined;
  canonicalLines: SquareCheckoutLine[];
  referenceId: string;
  locationId: string;
  totalCents: number;
  fulfillmentFeeCents: number;
  tipCents?: number;
  taxCents?: number;
  discountCents?: number;
}): { valid: true } | { valid: false; code: string } {
  const { squareOrder, canonicalLines, referenceId, locationId, totalCents, fulfillmentFeeCents } = args;
  if (!squareOrder || !squareOrder.id ||
      (squareOrder.reference_id ?? squareOrder.referenceId) !== referenceId ||
      (squareOrder.location_id ?? squareOrder.locationId) !== locationId) {
    return { valid: false, code: 'SQUARE_ORDER_IDENTITY_MISMATCH' };
  }
  const orderMoney = squareOrder.total_money ?? squareOrder.totalMoney;
  if (orderMoney?.currency !== 'USD') return { valid: false, code: 'SQUARE_ORDER_CURRENCY_MISMATCH' };
  const total = orderMoney.amount;
  if (!Number.isSafeInteger(total) || total !== totalCents) {
    return { valid: false, code: 'SQUARE_ORDER_TOTAL_MISMATCH' };
  }
  // An unexpected tax and an equal extra discount can cancel each other.
  // Match both amounts independently. The tip is already itemized below.
  const discount = args.discountCents ?? 0;
  const tax = args.taxCents ?? 0;
  const tip = args.tipCents ?? 0;
  const moneyMatches = (money: any, cents: number) => money == null
    ? cents === 0 : money.currency === 'USD' && money.amount === cents;
  if (![discount, tax, tip, fulfillmentFeeCents].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !moneyMatches(squareOrder.total_discount_money ?? squareOrder.totalDiscountMoney, discount) ||
      !moneyMatches(squareOrder.total_tax_money ?? squareOrder.totalTaxMoney, tax) ||
      !moneyMatches(squareOrder.total_service_charge_money ?? squareOrder.totalServiceChargeMoney, 0) ||
      !moneyMatches(squareOrder.total_tip_money ?? squareOrder.totalTipMoney, 0)) {
    return { valid: false, code: 'SQUARE_ORDER_ADJUSTMENT_MISMATCH' };
  }
  const providerLines = squareOrder.line_items ?? squareOrder.lineItems;
  if (!Array.isArray(providerLines)) return { valid: false, code: 'SQUARE_ORDER_LINES_MISSING' };
  const expected = new Map<string, { quantity: number; unitCents: number }>();
  let subtotal = 0;
  for (const line of canonicalLines) {
    subtotal += Number(line.quantity) * line.priceCents;
    const prior = expected.get(line.catalogObjectId);
    if (prior && prior.unitCents !== line.priceCents) {
      return { valid: false, code: 'SQUARE_ORDER_DUPLICATE_PRICE_CONFLICT' };
    }
    expected.set(line.catalogObjectId, {
      quantity: (prior?.quantity || 0) + Number(line.quantity),
      unitCents: line.priceCents,
    });
  }
  if (!Number.isSafeInteger(subtotal) || subtotal < 1 || discount > subtotal ||
      subtotal + fulfillmentFeeCents + tip + tax - discount !== totalCents) {
    return { valid: false, code: 'SQUARE_ORDER_BREAKDOWN_MISMATCH' };
  }
  let observedFee = 0;
  let observedTip = 0;
  for (const line of providerLines) {
    if ((line?.base_price_money ?? line?.basePriceMoney)?.currency !== 'USD') {
      return { valid: false, code: 'SQUARE_LINE_CURRENCY_MISMATCH' };
    }
    const id = line.catalog_object_id ?? line.catalogObjectId;
    if (typeof id === 'string' && id) {
      const matched = expected.get(id);
      if (!matched) return { valid: false, code: 'SQUARE_ORDER_NONCANONICAL_LINE' };
      const quantity = Number(line.quantity);
      const unitCents = line.base_price_money?.amount ?? line.basePriceMoney?.amount;
      if (!Number.isSafeInteger(quantity) || quantity < 1 ||
          !Number.isSafeInteger(unitCents) || unitCents !== matched.unitCents) {
        return { valid: false, code: 'SQUARE_ORDER_QUANTITY_OR_UNIT_PRICE_INVALID' };
      }
      expected.set(id, { quantity: matched.quantity - quantity, unitCents: matched.unitCents });
    } else {
      const label = String(line.name || '').trim();
      const amount = line.base_price_money?.amount ?? line.basePriceMoney?.amount;
      if (!['Shipping', 'Delivery', 'Delivery tip'].includes(label) ||
          !Number.isSafeInteger(amount) || amount < 1 || Number(line.quantity) !== 1) {
        return { valid: false, code: 'SQUARE_ORDER_ADHOC_PRODUCT_FORBIDDEN' };
      }
      if (label === 'Delivery tip' && observedTip === 0) observedTip = amount;
      else if (label !== 'Delivery tip' && observedFee === 0) observedFee = amount;
      else return { valid: false, code: 'SQUARE_ORDER_LINES_OR_FEES_MISMATCH' };
    }
  }
  if ([...expected.values()].some(row => row.quantity !== 0) || observedFee !== fulfillmentFeeCents || observedTip !== (args.tipCents ?? 0)) {
    return { valid: false, code: 'SQUARE_ORDER_LINES_OR_FEES_MISMATCH' };
  }
  return { valid: true };
}

/**
 * Checkout uses freshly fetched Square IN_STOCK results for the exact item
 * variations, never a parent aggregate, webhook notification, or old physical
 * count. The provider fetch itself establishes freshness; calculated_at is the
 * time Square last changed a count, not necessarily the query time.
 * This is a read-only precharge check, NOT a transactional hold.
 */
export function validateVariationStockForCheckout(
  lines: SquareCheckoutLine[],
  counts: Map<string, { quantity: number | null; countStatus: string }>,
): { valid: true } | { valid: false; code: string } {
  if (!Array.isArray(lines) || lines.length === 0) {
    return { valid: false, code: 'SQUARE_STOCK_LINES_MISSING' };
  }
  const requested = new Map<string, number>();
  for (const line of lines) {
    const count = Number(line.quantity);
    if (!line.catalogObjectId || !Number.isSafeInteger(count) || count < 1) {
      return { valid: false, code: 'SQUARE_STOCK_QUANTITY_INVALID' };
    }
    const sum = (requested.get(line.catalogObjectId) || 0) + count;
    if (!Number.isSafeInteger(sum)) return { valid: false, code: 'SQUARE_STOCK_QUANTITY_INVALID' };
    requested.set(line.catalogObjectId, sum);
  }
  for (const [variationId, quantity] of requested) {
    const live = counts?.get(variationId);
    if (!live || live.countStatus !== 'reported' ||
        !Number.isSafeInteger(live.quantity) || Number(live.quantity) < 0) {
      return { valid: false, code: 'SQUARE_VARIATION_STOCK_UNVERIFIED' };
    }
    if (Number(live.quantity) < quantity) {
      return { valid: false, code: 'SQUARE_VARIATION_STOCK_INSUFFICIENT' };
    }
  }
  return { valid: true };
}
