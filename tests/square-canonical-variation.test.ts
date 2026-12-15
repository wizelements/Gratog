import { describe, it, expect } from 'vitest';
import {
  canonicalVariationId, certifyCanonicalSquareVariation, verifyCanonicalSquareOrder,
} from '@/lib/square/canonical-variation';

const itemId = 'ITEM0123456789012345678901';
const variationId = 'VAR01234567890123456789012';
const locationId = 'LOC01234567890123456789012';
const orderLine = () => ({
  name: 'Calm Waters', productId: 'calm-waters',
  catalogObjectId: variationId, quantity: 2, priceCents: 1199,
});
const squareVariation = (override: Record<string, any> = {}) => ({
  id: variationId,
  type: 'ITEM_VARIATION',
  is_deleted: false,
  present_at_all_locations: true,
  item_variation_data: {
    item_id: itemId, pricing_type: 'FIXED_PRICING',
    price_money: { amount: 1199, currency: 'USD' },
  },
  ...override,
});
const squareParent = () => ({
  id: itemId, type: 'ITEM', item_data: { name: 'Calm Waters', variations: [{ id: variationId }] },
  is_deleted: false, present_at_all_locations: true,
});
const verify = (item: any = orderLine(), catalogObject: any = squareVariation(), mappedSquareItem: any = squareParent()) =>
  certifyCanonicalSquareVariation({ item, catalogObject, mappedSquareItem, locationId });

describe('Square canonical variation checkout admission', () => {
  it('accepts exactly mapped live 16 oz variation with exact merchant-approved price', () => {
    const result = verify();
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.line.catalogObjectId).toBe(variationId);
      expect(result.line.priceCents).toBe(1199);
      expect(result.line.quantity).toBe('2');
    }
  });

  it('rejects ad-hoc product, parent ITEM IDs, and conflicting stale variant IDs', () => {
    expect(canonicalVariationId({ name: 'Calm Waters' })).toBeNull();
    expect(verify({ ...orderLine(), catalogObjectId: itemId }).valid).toBe(false);
    expect(verify({ ...orderLine(), variationId: 'OTHER01234567890123456789' }).valid).toBe(false);
  });

  it('rejects archived, cross-location, mis-parented and missing variations', () => {
    expect(verify(orderLine(), squareVariation({ is_deleted: true })).valid).toBe(false);
    expect(verify(orderLine(), squareVariation({ present_at_all_locations: false, present_at_location_ids: ['DIFFERENT'] })).valid).toBe(false);
    expect(verify(orderLine(), squareVariation({ item_variation_data: { item_id: 'WRONG', price_money: { amount: 1199, currency: 'USD' } } })).valid).toBe(false);
    expect(verify(orderLine(), squareVariation(), { ...squareParent(), item_data: { name: 'Calm Waters', variations: [] } }).valid).toBe(false);
  });

  it('rejects stale Square price, variable pricing and invalid quantity before charge', () => {
    expect(verify(orderLine(), squareVariation({
      item_variation_data: { item_id: itemId, price_money: { amount: 999, currency: 'USD' } },
    })).valid).toBe(false);
    expect(verify({ ...orderLine(), quantity: 0 }).valid).toBe(false);
    expect(verify(orderLine(), squareVariation({
      item_variation_data: { item_id: itemId, pricing_type: 'VARIABLE_PRICING', price_money: { amount: 1199, currency: 'USD' } },
    })).valid).toBe(false);
  });
});

describe('Square order readback before capture', () => {
  const expected = () => ({
    squareOrder: {
      id: 'ORDER_X', reference_id: 'LOCAL_ORDER',
      location_id: locationId,
      total_money: { amount: 2498, currency: 'USD' },
      line_items: [
        { catalog_object_id: variationId, quantity: '2', base_price_money: { amount: 1199, currency: 'USD' } },
        { name: 'Shipping', quantity: '1', base_price_money: { amount: 100, currency: 'USD' } },
      ],
    },
    canonicalLines: [{ catalogObjectId: variationId, name: 'Calm Waters', quantity: '2', priceCents: 1199 }],
    referenceId: 'LOCAL_ORDER', locationId, totalCents: 2498, fulfillmentFeeCents: 100,
  });

  it('accepts exact product, fulfillment fee, location and total', () => {
    expect(verifyCanonicalSquareOrder(expected()).valid).toBe(true);
  });
  it('rejects provider total mismatch, cross-location order and fake reference ID', () => {
    expect(verifyCanonicalSquareOrder({ ...expected(), totalCents: 2400 }).valid).toBe(false);
    expect(verifyCanonicalSquareOrder({ ...expected(), locationId: 'ANOTHER' }).valid).toBe(false);
    expect(verifyCanonicalSquareOrder({ ...expected(), referenceId: 'OTHER_ORDER' }).valid).toBe(false);
  });
  it('rejects provider unit price overrides even if the aggregate order total matches', () => {
    const altered = expected();
    altered.squareOrder.line_items[0].base_price_money.amount = 1198;
    expect(verifyCanonicalSquareOrder(altered).valid).toBe(false);
  });
  it('rejects ad-hoc product and mismatched SKU even if total is correct', () => {
    const a = expected();
    a.squareOrder.line_items[0] = { name: 'Order Payment', quantity: '1', base_price_money: { amount: 2398, currency: 'USD' } } as any;
    expect(verifyCanonicalSquareOrder(a).valid).toBe(false);
    const b = expected();
    b.squareOrder.line_items[0].catalog_object_id = 'VAR_OTHER_9999999999999';
    expect(verifyCanonicalSquareOrder(b).valid).toBe(false);
  });
  it('rejects duplicate or extra provider lines and missing delivery fee', () => {
    const a = expected();
    a.squareOrder.line_items.push({ name: 'Extra', quantity: '1', base_price_money: { amount: 0, currency: 'USD' } } as any);
    expect(verifyCanonicalSquareOrder(a).valid).toBe(false);
    expect(verifyCanonicalSquareOrder({ ...expected(), fulfillmentFeeCents: 0 }).valid).toBe(false);
  });
});

describe('Square independent discount and tax readback', () => {
  const money = (amount: number) => ({ amount, currency: 'USD' });
  const args = {
    squareOrder: {
      id: 'PROVIDER', location_id: locationId, reference_id: 'LOCAL',
      line_items: [{ catalog_object_id: variationId, quantity: '1', base_price_money: money(1200) }],
      total_money: money(1100), total_discount_money: money(100), total_tax_money: money(0),
    },
    canonicalLines: [{ catalogObjectId: variationId, quantity: '1', priceCents: 1200, name: 'Mint' }],
    locationId, referenceId: 'LOCAL', totalCents: 1100, fulfillmentFeeCents: 0,
    discountCents: 100, taxCents: 0,
  };
  it('accepts a verified discount and rejects equal-offset unapproved adjustments', () => {
    expect(verifyCanonicalSquareOrder(args).valid).toBe(true);
    for (const changes of [
      { total_discount_money: money(110), total_tax_money: money(10) },
      { total_discount_money: undefined }, { total_discount_money: { amount: 100, currency: 'CAD' } },
      { total_tip_money: money(5) }, { total_service_charge_money: money(20) },
    ]) {
      expect(verifyCanonicalSquareOrder({ ...args, squareOrder: { ...args.squareOrder, ...changes } }).valid).toBe(false);
    }
  });
  it('checks the full arithmetic even if provider and stored total agree', () => {
    expect(verifyCanonicalSquareOrder({ ...args, totalCents: 1111,
      squareOrder: { ...args.squareOrder, total_money: money(1111) } }).valid).toBe(false);
  });
});
