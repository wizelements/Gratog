/**
 * Square inventory.count.updated wraps counts in data.object.inventory_counts.
 * Never convert a missing field to zero or turn a webhook into a checkout-ready
 * stock verification. Checkout requires a separate, fresh Square REST readback.
 * https://developer.squareup.com/reference/square/webhooks/inventory.count.updated
 */
export interface SquareInventoryCountChange {
  variationId: string;
  locationId: string;
  state: string;
  quantity: number;
  calculatedAt: string;
}

export function parseSquareInventoryCountEvent(object: unknown): SquareInventoryCountChange[] {
  if (!object || typeof object !== 'object' || !Array.isArray((object as any).inventory_counts)) {
    throw new Error('SQUARE_INVENTORY_COUNTS_ARRAY_REQUIRED');
  }

  const rows = (object as { inventory_counts: unknown[] }).inventory_counts;
  if (rows.length === 0) throw new Error('SQUARE_INVENTORY_COUNTS_EMPTY');
  const parsed: SquareInventoryCountChange[] = [];

  for (const value of rows) {
    if (!value || typeof value !== 'object') throw new Error('SQUARE_INVENTORY_COUNT_INVALID');
    const row = value as Record<string, unknown>;
    if (typeof row.state !== 'string' || !row.state.trim()) {
      throw new Error('SQUARE_INVENTORY_COUNT_STATE_REQUIRED');
    }
    const variationId = row.catalog_object_id;
    const locationId = row.location_id;
    const quantityString = row.quantity;
    const calculatedAt = row.calculated_at;
    if (typeof variationId !== 'string' || !variationId.trim() ||
        typeof locationId !== 'string' || !locationId.trim() ||
        typeof calculatedAt !== 'string' || !Number.isFinite(Date.parse(calculatedAt)) ||
        (typeof quantityString !== 'string' && typeof quantityString !== 'number') ||
        !/^-?\d+$/.test(String(quantityString))) {
      throw new Error('SQUARE_INVENTORY_COUNT_FIELDS_INVALID');
    }
    const quantity = Number(quantityString);
    if (!Number.isSafeInteger(quantity)) throw new Error('SQUARE_INVENTORY_COUNT_QUANTITY_INVALID');
    parsed.push({
      variationId: variationId.trim(),
      locationId: locationId.trim(),
      state: row.state.trim(),
      quantity,
      calculatedAt,
    });
  }
  return parsed;
}
