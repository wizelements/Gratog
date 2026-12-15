import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { marketCalendar } from '@/adapters/fulfillmentAdapter';
import { randomUUID } from 'node:crypto';
import { verifyOrderAccessToken } from '@/lib/order-access-token';

// Exercise the actual POST, pricing, unique order admission, transaction and
// token generation. Substitute only the connection for a disposable database.
const fixture = vi.hoisted(() => ({ connection: vi.fn() }));
vi.mock('@/lib/db-optimized', () => ({ connectToDatabase: fixture.connection }));

import { product, pickup, payload, submit } from './helpers/checkout-buyer';

beforeEach(() => {
  vi.stubEnv('DATABASE_PROVIDER', 'mongodb');
  vi.stubEnv('VERCEL_ENV', 'development');
  vi.stubEnv('ORDER_ACCESS_TOKEN_SECRET', randomUUID());
});
afterEach(() => { vi.unstubAllEnvs(); fixture.connection.mockReset(); });

describe('checkout buyer POST', () => {
  const orders = new Map<string, any>();
  const inventory = { ...product, isPreorder: false, marketExclusive: false };
  const collection = {
    createIndex: vi.fn(async () => 'checkout_attempt_key_unique'),
    findOne: vi.fn(async (query: any) => orders.get(query.checkoutAttemptKey) || null),
    insertOne: vi.fn(async (row: any) => {
      if (orders.has(row.checkoutAttemptKey)) throw Object.assign(new Error('duplicate'), { code: 11000 });
      orders.set(row.checkoutAttemptKey, row);
      return { acknowledged: true };
    }),
    findOneAndUpdate: vi.fn(),
    find: vi.fn(() => ({ toArray: async () => [inventory] })),
  };
  beforeEach(() => {
    orders.clear();
    Object.assign(inventory, { marketExclusive: false, isPreorder: false });
    fixture.connection.mockResolvedValue({
      client: { startSession: () => ({ withTransaction: (fn: any) => fn(), endSession: vi.fn() }) },
      db: { collection: () => collection },
    });
  });
  it('shares only an in-flight identical guest attempt and rechecks the menu on replay', async () => {
    const body = payload(), key = randomUUID();
    collection.createIndex.mockClear();
    const results = await Promise.all(Array.from({length:24}, () => submit(body, key)));
    expect(results.every(r => r.status === 200 && r.order.id === results[0].order.id)).toBe(true);
    expect(collection.createIndex).toHaveBeenCalledTimes(1);
    inventory.isPreorder = true;
    expect((await submit(body,key)).status).toBe(422);
    expect(orders.size).toBe(1);
  });
  it('returns the same priced order and guest access on concurrent delivery and retry', async () => {
    const body = payload(), key = randomUUID();
    const results = await Promise.all(Array.from({ length: 12 }, () => submit(body, key)));
    results.push(await submit(body, key));
    expect(results.every(r => r.status === 200)).toBe(true);
    expect(orders.size).toBe(1);
    for (const { order } of results) {
      expect(order.id).toBe(orders.get(key).id);
      expect(order.pricing.total).toBe(12);
      expect(verifyOrderAccessToken(order.orderAccessToken, { expectedOrderId: order.id }))
        .toMatchObject({ orderId: order.id, email: body.customer.email });
    }
    expect(await submit({ ...body, cart: [{ ...body.cart[0], quantity: 2 }] }, key))
      .toMatchObject({ status: 409, code: 'CHECKOUT_ATTEMPT_CONFLICT' });
    expect(orders.size).toBe(1);
  });
  it.each([
    { fulfillmentType: 'unknown' }, { fulfillmentType: 'SHIPPING' }, { fulfillmentType: '' },
    { pickup: { ...pickup(), locationId: 'other' } }, { pickup: { ...pickup(), date: '2020-01-01' } },
    { fulfillment: { type: 'shipping' } },
    { pickup: { ...pickup(), date: pickup().date.replace('T15:', 'T23:') } },
  ])('refuses invalid or conflicting fulfillment %#', async (overrides) => {
    expect((await submit({ ...payload(), ...overrides }, randomUUID())).status).toBe(422);
    expect(orders.size).toBe(0);
  });
  it('blocks a market item at another pickup location even if browser omits restrictions', async () => {
    inventory.marketExclusive = true;
    const body = { ...payload(), fulfillmentType: 'pickup_dunwoody', pickup: { ...pickup(), locationId: 'dunwoody' } };
    expect(await submit(body, randomUUID())).toMatchObject({ status: 422, code: 'MARKET_PICKUP_REQUIRED' });
    expect(orders.size).toBe(0);
  });
  it('requires explicit preorder consent and persists the terms for payment', async () => {
    inventory.isPreorder = true;
    const body = payload(), key = randomUUID();
    expect(await submit(body, key)).toMatchObject({ status: 422, code: 'PREORDER_ACKNOWLEDGEMENT_REQUIRED' });
    expect(orders.size).toBe(0);
    const consent = { preorderAcknowledged: true, preorderTermsVersion: '2026-10-31' };
    expect((await submit({ ...body, ...consent }, key)).status).toBe(200);
    expect(orders.get(key)).toMatchObject(consent);
  });
});

describe('pickup calendar in Atlanta', () => {
  afterEach(() => { vi.useRealTimers(); });
  it.each([
    ['2026-03-07T12:00:00Z', '2026-03-14T15:00:00.000Z'],
    ['2026-10-31T11:30:00Z', '2026-11-07T15:00:00.000Z'],
    ['2026-11-07T03:59:00Z', '2026-11-07T15:00:00.000Z'],
  ])('returns four future Saturdays for %s', (now, first) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    const dates = marketCalendar('serenbe');
    expect(dates).toHaveLength(4);
    expect(dates[0].toISOString()).toBe(first);
    expect(dates.every(date => date.getUTCDay() === 6 && date.getUTCHours() === 15)).toBe(true);
    expect(marketCalendar('other')).toEqual([]);
  });
});
