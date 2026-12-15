import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MongoClient } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { createOrReuseCheckoutOrder, CheckoutAttemptConflictError } from '@/lib/checkout/single-order';
import { reserveMarketPreorderAttempt, completeMarketPreorderAttempt } from '@/lib/preorder/single-attempt';
import { reserveCheckoutInventory, releaseCheckoutInventory, commitCheckoutInventory } from '@/lib/checkout/stock-reservation';
import { reconcileCapturedSquareRefund } from '@/lib/checkout/square-refund-ledger';

const mongoUri = process.env.MONGODB_URI;
const run = mongoUri?.includes('tog_checkout_race_ci') ? describe : describe.skip;
let client: MongoClient;
let db: any;
const verifiedRow = (productId: string, currentStock: number) => ({
  productId, currentStock, isActive: true, stockVerified: true,
  stockSource: 'merchant_physical_count', stockVerifiedAt: new Date(),
});

run('real Mongo replica-set checkout uniqueness', () => {
  beforeAll(async () => {
    client = new MongoClient(mongoUri!);
    await client.connect();
    const hello = await client.db('admin').command({ hello: 1 });
    if (!hello.setName) throw new Error('This integration proof requires a genuine Mongo replica set');
    db = client.db('tog_checkout_race_ci');
  }, 25_000);

  afterAll(async () => {
    if (db) await db.dropDatabase();
    if (client) await client.close();
  }, 25_000);

  it('creates exactly one committed order across 24 concurrent transactions', async () => {
    const orders = db.collection('orders');
    const key = randomUUID();
    const fingerprint = 'same-cart-and-pickup';
    const create = async () => {
      const session = client.startSession();
      try {
        return await session.withTransaction(async () => {
          // A real committed Mongo transaction, not an in-memory fake.
          const order = { id: randomUUID(), checkoutAttemptKey: key, checkoutRequestFingerprint: fingerprint };
          await orders.insertOne(order, { session });
          return order;
        });
      } finally {
        await session.endSession();
      }
    };
    const request = {
      collection: orders, key, fingerprint, create,
      existingResponse: (order: any) => order,
    };
    const responses = await Promise.all(Array.from({ length: 24 }, () => createOrReuseCheckoutOrder(request)));
    expect(new Set(responses.map(x => x.id)).size).toBe(1);
    expect(await orders.countDocuments({ checkoutAttemptKey: key })).toBe(1);
    await expect(createOrReuseCheckoutOrder({ ...request, fingerprint: 'changed-quantity' }))
      .rejects.toBeInstanceOf(CheckoutAttemptConflictError);
    expect(await orders.countDocuments({ checkoutAttemptKey: key })).toBe(1);
  }, 30_000);

  it('allows just one market Square-link admission across 24 concurrent intents', async () => {
    const key = randomUUID();
    const fingerprint = 'market-cart-and-schedule';
    const attempts = await Promise.all(Array.from({ length: 24 },
      () => reserveMarketPreorderAttempt(key, fingerprint)));
    expect(attempts.filter(x => x.state === 'new')).toHaveLength(1);
    expect(attempts.filter(x => x.state === 'pending')).toHaveLength(23);
    const saved = { success: true, orderNumber: 'PRE-TEST', payment: { url: 'https://example.invalid/square-test' } };
    await completeMarketPreorderAttempt(key, saved, 'complete');
    expect(await reserveMarketPreorderAttempt(key, fingerprint)).toMatchObject({
      state: 'replay', result: saved,
    });
    expect((await reserveMarketPreorderAttempt(key, 'changed-cart')).state).toBe('conflict');
    expect(await db.collection('market_preorder_attempts').countDocuments({ key })).toBe(1);
  }, 30_000);
  it('refuses unverified or expired balances without taking stock', async () => {
    for (const patch of [{ stockVerified: false }, { stockVerifiedAt: new Date(0) }]) {
      const productId = 'revoked-' + randomUUID();
      const orderId = randomUUID();
      await db.collection('inventory').insertOne({ ...verifiedRow(productId, 1), ...patch });
      const claim = await reserveCheckoutInventory(db, client, {
        orderId, items: [{ productId, quantity: 1 }],
      });
      expect(claim.valid).toBe(false);
      expect(await db.collection('checkout_stock_claims').countDocuments({ orderId })).toBe(0);
      expect((await db.collection('inventory').findOne({ productId })).currentStock).toBe(1);
    }
  }, 30_000);
  it('does not debit or restore ambiguous inventory and preserves the claim for reconciliation', async () => {
    const inventory = db.collection('inventory');
    const claims = db.collection('checkout_stock_claims');
    const productId = randomUUID();
    const orderId = randomUUID();
    const items = [{ productId, quantity: 1 }];
    await inventory.insertOne(verifiedRow(productId, 1));
    expect((await reserveCheckoutInventory(db, client, { orderId, items })).valid).toBe(true);
    await inventory.insertOne(verifiedRow(productId, 1));
    const second = randomUUID();
    expect((await reserveCheckoutInventory(db, client, { orderId: second, items })).valid).toBe(false);
    expect(await claims.countDocuments({ orderId: second })).toBe(0);
    await expect(releaseCheckoutInventory(db, client, orderId)).rejects.toThrow(/ambiguous/i);
    expect((await claims.findOne({ orderId })).status).toBe('reserved');
    expect(await inventory.countDocuments({ productId, currentStock: 0 })).toBe(1);
    expect(await inventory.countDocuments({ productId, currentStock: 1 })).toBe(1);
  }, 30_000);

  it('admits exactly one of 24 DISTINCT checkout orders for the final stock unit', async () => {
    const productId = 'final-unit-' + randomUUID();
    await db.collection('inventory').insertOne(verifiedRow(productId, 1));
    const results = await Promise.all(Array.from({ length: 24 }, (_, n) =>
      reserveCheckoutInventory(db, client, {
        orderId: 'other-customer-' + n + '-' + randomUUID(),
        items: [{ productId, quantity: 1 }],
      }),
    ));
    expect(results.filter(result => result.valid)).toHaveLength(1);
    expect(results.filter(result => !result.valid)).toHaveLength(23);
    expect((await db.collection('inventory').findOne({ productId })).currentStock).toBe(0);
    const claims = await db.collection('checkout_stock_claims').find({ 'items.productId': productId }).toArray();
    expect(claims.filter((claim: any) => claim.status === 'reserved')).toHaveLength(1);
  }, 35_000);

  it('reserves an entire multi-item cart atomically and restores stock after proven decline', async () => {
    const first = 'stock-A-' + randomUUID();
    const second = 'stock-B-' + randomUUID();
    const orderId = randomUUID();
    const items = [{ productId: first, quantity: 2 }, { productId: second, quantity: 1 }];
    await db.collection('inventory').insertMany([
      verifiedRow(first, 3),
      verifiedRow(second, 0),
    ]);
    const rejected = await reserveCheckoutInventory(db, client, { orderId, items });
    expect(rejected.valid).toBe(false);
    expect((await db.collection('inventory').findOne({ productId: first })).currentStock).toBe(3);
    expect(await db.collection('checkout_stock_claims').countDocuments({ orderId })).toBe(0);

    await db.collection('inventory').updateOne({ productId: second }, { $set: { currentStock: 1 } });
    expect((await reserveCheckoutInventory(db, client, { orderId, items })).valid).toBe(true);
    expect((await reserveCheckoutInventory(db, client, { orderId, items })).valid).toBe(true);
    expect((await db.collection('inventory').findOne({ productId: first })).currentStock).toBe(1);
    expect((await db.collection('inventory').findOne({ productId: second })).currentStock).toBe(0);

    expect(await releaseCheckoutInventory(db, client, orderId, 'verified_decline')).toBe(true);
    expect(await releaseCheckoutInventory(db, client, orderId, 'duplicate_decline')).toBe(false);
    expect((await db.collection('inventory').findOne({ productId: first })).currentStock).toBe(3);
    expect((await db.collection('inventory').findOne({ productId: second })).currentStock).toBe(1);
    expect((await reserveCheckoutInventory(db, client, { orderId, items })).valid).toBe(true);
    const confirmed = await Promise.all(Array.from({ length: 12 },
      () => commitCheckoutInventory(db, client, orderId)));
    expect(confirmed.filter(result => !result.skipped)).toHaveLength(1);
    expect(confirmed.filter(result => result.skipped)).toHaveLength(11);
    expect(await db.collection('inventory_events').countDocuments({ type: 'order_debit', orderId })).toBe(1);
    // Capture commits the already withheld quantity: NEVER subtract a second time.
    expect((await db.collection('inventory').findOne({ productId: first })).currentStock).toBe(1);
    expect((await db.collection('inventory').findOne({ productId: second })).currentStock).toBe(0);
    expect(await releaseCheckoutInventory(db, client, orderId, 'late_decline')).toBe(false);
  }, 35_000);

  it('deduplicates concurrent Square refund events across online and market orders', async () => {
    for (const orderId of ['site:', 'market:']) {
      const id = orderId + randomUUID();
      const paymentId = 'pay-' + randomUUID();
      const firstRefundId = 'refund-' + randomUUID();
      const first = {
        orderId: id, paymentId, refundId: firstRefundId,
        amountCents: 100, paidCents: 1199, currency: 'USD',
      };
      const replay = await Promise.all(Array.from({ length: 12 },
        () => reconcileCapturedSquareRefund(db, first)));
      expect(replay.every(result => result.paymentStatus === 'partially_refunded')).toBe(true);
      expect(replay.every(result => result.refundedCents === 100)).toBe(true);
      expect(await db.collection('square_refund_entries').countDocuments({ refundId: firstRefundId })).toBe(1);
      await expect(reconcileCapturedSquareRefund(db, { ...first, amountCents: 101 }))
        .rejects.toThrow(/mismatched/i);
      const final = await reconcileCapturedSquareRefund(db, {
        ...first, refundId: 'refund-' + randomUUID(), amountCents: 1099,
      });
      expect(final).toMatchObject({
        refundedCents: 1199, fullyRefunded: true, paymentStatus: 'refunded',
      });
      expect(await db.collection('square_refund_entries').countDocuments({ orderId: id })).toBe(2);
    }
  }, 30_000);

});
