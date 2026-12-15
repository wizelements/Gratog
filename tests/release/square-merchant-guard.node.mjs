// Dependency-free security smoke checks. Run: node --experimental-strip-types --test tests/release/square-merchant-guard.node.mjs
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseSquareInventoryCountEvent } from '../../lib/square/inventory-count-event.ts';
import {
  certifyCanonicalSquareVariation, verifyCanonicalSquareOrder, validateVariationStockForCheckout,
} from '../../lib/square/canonical-variation.ts';

const locationId = 'LOCATION01234567890123456789';
const parentId = 'ITEM0123456789012345678901';
const variationId = 'VAR01234567890123456789012';
const product = { name: 'Calm Waters', catalogObjectId: variationId, priceCents: 1199, quantity: 1 };
const variation = {
  id: variationId, type: 'ITEM_VARIATION', present_at_all_locations: true,
  item_variation_data: {
    item_id: parentId, price_money: { amount: 1199, currency: 'USD' }, pricing_type: 'FIXED_PRICING',
  },
};
const parent = {
  id: parentId, type: 'ITEM', present_at_all_locations: true,
  item_data: { name: 'Calm Waters', variations: [{ id: variationId }] },
};

test('Square inventory_count event uses the documented array and preserves negative stock as unsafe', () => {
  const parsed = parseSquareInventoryCountEvent({
    inventory_counts: [
      { catalog_object_id: variationId, location_id: locationId,
        state: 'IN_STOCK', quantity: '-6', calculated_at: '2026-12-04T12:00:00Z' },
    ],
  });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].quantity, -6);
});

test('Square missing, fractional and fabricated count values are rejected', () => {
  assert.throws(() => parseSquareInventoryCountEvent({ quantity: '9' }));
  assert.throws(() => parseSquareInventoryCountEvent({ inventory_counts: [{
    catalog_object_id: variationId, location_id: locationId,
    state: 'IN_STOCK', quantity: '1.4', calculated_at: '2026-12-04T12:00:00Z',
  }] }));
});

test('Fresh, unique canonical Square variation and price are admitted', () => {
  const result = certifyCanonicalSquareVariation({
    item: product, catalogObject: variation, mappedSquareItem: parent, locationId,
  });
  assert.equal(result.valid, true);
});

test('Cross-location, parent mismatch and mismatched money are never admitted', () => {
  const args = { item: product, catalogObject: variation, mappedSquareItem: parent, locationId };
  assert.equal(certifyCanonicalSquareVariation({
    ...args, catalogObject: { ...variation,
      present_at_all_locations: false, present_at_location_ids: ['DIFFERENT_LOCATION'] },
  }).valid, false);
  assert.equal(certifyCanonicalSquareVariation({
    ...args, mappedSquareItem: { ...parent, item_data: { variations: [] } },
  }).valid, false);
  assert.equal(certifyCanonicalSquareVariation({
    ...args, catalogObject: { ...variation,
      item_variation_data: { ...variation.item_variation_data,
        price_money: { amount: 1099, currency: 'USD' } } },
  }).valid, false);
});

test('Before payment, provider order is denied if it uses an ad-hoc product', () => {
  const payload = {
    squareOrder: {
      id: 'ORDER_A', reference_id: 'ORDER_LOCAL', location_id: locationId,
      total_money: { amount: 1199, currency: 'USD' },
      line_items: [{
        catalog_object_id: variationId, quantity: '1',
        base_price_money: { amount: 1199, currency: 'USD' },
      }],
    },
    canonicalLines: [{
      catalogObjectId: variationId, name: 'Calm Waters', quantity: '1', priceCents: 1199,
    }],
    referenceId: 'ORDER_LOCAL', locationId, totalCents: 1199, fulfillmentFeeCents: 0,
  };
  assert.equal(verifyCanonicalSquareOrder(payload).valid, true);
  assert.equal(verifyCanonicalSquareOrder({
    ...payload,
    squareOrder: { ...payload.squareOrder, line_items: [
      { name: 'Order Payment', quantity: '1', base_price_money: { amount: 1199, currency: 'USD' } },
    ] },
  }).valid, false);
  assert.equal(verifyCanonicalSquareOrder({
    ...payload,
    squareOrder: { ...payload.squareOrder, line_items: [
      { catalog_object_id: variationId, quantity: '1', base_price_money: { amount: 1099, currency: 'USD' } },
    ] },
  }).valid, false);
});

test('Square selected-variation count must cover the exact cart, not product aggregate', () => {
  const lines = [
    { catalogObjectId: variationId, quantity: '2', priceCents: 1199, name: 'Calm Waters' },
    { catalogObjectId: variationId, quantity: '1', priceCents: 1199, name: 'Calm Waters' },
  ];
  assert.equal(validateVariationStockForCheckout(lines,
    new Map([[variationId, { quantity: 3, countStatus: 'reported' }]])).valid, true);
  assert.equal(validateVariationStockForCheckout(lines,
    new Map([[variationId, { quantity: 2, countStatus: 'reported' }]])).valid, false);
  assert.equal(validateVariationStockForCheckout(lines,
    new Map([[variationId, { quantity: null, countStatus: 'unknown' }]])).valid, false);
  assert.equal(validateVariationStockForCheckout(lines,
    new Map([[variationId, { quantity: 7, countStatus: 'negative_on_hand' }]])).valid, false);
  assert.equal(validateVariationStockForCheckout(lines, new Map()).valid, false);
});
