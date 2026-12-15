import { describe, expect, it } from 'vitest';
import { validateMarketOnlyFulfillment } from '@/lib/order-admission';

const items = [{ marketExclusive: true }];

describe('market-only fulfillment admission', () => {
  it.each([
    { fulfillmentType: 'pickup', pickup: { locationId: 'browns-mill' } },
    { fulfillmentType: 'pickup_market', pickup: { locationId: 'browns-mill' } },
    { fulfillmentType: 'pickup_dunwoody', pickup: { locationId: 'dunwoody' } },
    { fulfillmentType: 'shipping' },
    { fulfillmentType: 'delivery' },
  ])('rejects market-only lines before charging for %j', (order) => {
    expect(validateMarketOnlyFulfillment(order, items)).toMatchObject({
      valid: false, code: 'MARKET_PICKUP_REQUIRED',
    });
  });

  it('preserves the dedicated Serenbe path and ordinary Browns Mill requests', () => {
    expect(validateMarketOnlyFulfillment({
      fulfillment: { type: 'pickup_market', pickup: { locationId: 'serenbe' } },
    }, items)).toEqual({ valid: true });
    expect(validateMarketOnlyFulfillment({
      fulfillmentType: 'pickup', pickup: { locationId: 'browns-mill' },
    }, [{ marketExclusive: false }])).toEqual({ valid: true });
  });
});
