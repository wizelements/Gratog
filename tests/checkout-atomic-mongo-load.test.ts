/** Live ACID Mongo replica-set deduplication contract, isolated GitHub CI only. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoClient } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { withAtomicIdempotencyClaim } from '@/lib/idempotency';

import { verifyOrderMapping } from '@/lib/square/order-mapping';
import { product, payload, submit } from './helpers/checkout-buyer';
import { getTestCatalogObject, getTestOrder, createTestBuyer, pay, locationId } from './helpers/checkout-payment';
const fixture = vi.hoisted(() => ({ connection: vi.fn(), payment: vi.fn() }));
vi.mock('@/lib/square-api', () => ({
  createPayment: fixture.payment,
  getCatalogObject: (id: string) => getTestCatalogObject(id),
  createOrder: (input: { referenceId: string }) => getTestOrder('sq-' + input.referenceId),
  getOrder: (id: string) => getTestOrder(id),
}));
vi.mock('@/lib/square-live-inventory', () => ({
  readSquareLiveInventory: async (ids: string[]) => new Map(ids.map(id => [id, { countStatus: 'reported', quantity: 1 }])),
}));
vi.mock('@/lib/rewards-security', () => ({ verifyRequestAuthentication: async () => ({ authenticated: false }) }));
vi.mock('@/lib/critical-operations', () => ({}));
vi.mock('@/lib/logger', () => ({ createLogger: () => ({}), logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('@/lib/enhanced-rewards', () => ({}));
vi.mock('@/lib/resend-email', () => ({}));
vi.mock('@/lib/staff-notifications', () => ({}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('@/lib/db-optimized', () => ({ connectToDatabase: fixture.connection }));

const URI=process.env.PREORDER_TEST_MONGO_URI;
const suite=URI?describe:describe.skip;
suite('real Mongo checkout idempotency concurrency',()=>{
  let client:MongoClient, db:any;
  const fingerprint='c'.repeat(64);
  beforeAll(async()=>{
    if (!URI || !/^mongodb:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/.test(URI)) {
      throw new Error('This disposable test requires a loopback Mongo replica set');
    }
    client=new MongoClient(URI!,{maxPoolSize:50});
    await client.connect();
    db=client.db('tog_idem_cert_'+randomUUID().replaceAll('-',''));
  },20000);
  afterAll(async()=>{if(client){await db.dropDatabase();await client.close()}},20000);
  it('1,000 overlapping identical checkout requests execute one database order insertion',async()=>{
    const claimId=randomUUID();
    let actualCreates=0;
    const op=async()=>{
      actualCreates++;
      await db.collection('orders').insertOne({id:'single-order',createdAt:new Date()});
      // Delay completion to force duplicates to observe in-progress claim.
      await new Promise(r=>setTimeout(r,50));
      return {success:true,id:'single-order'};
    };
    const started=Date.now();
    const results=await Promise.allSettled(Array.from({length:1000},()=>
      withAtomicIdempotencyClaim(db.collection('idempotency_keys'),claimId,op,86400,fingerprint)
    ));
    const admitted=results.filter(x=>x.status==='fulfilled');
    const rejected=results.filter(x=>x.status==='rejected');
    const unexpected=rejected.filter(x=>(x as PromiseRejectedResult).reason?.code!=='ORDER_ALREADY_PROCESSING');
    const count=await db.collection('orders').countDocuments({});
    const replay=await withAtomicIdempotencyClaim(db.collection('idempotency_keys'),claimId,
      async()=>{throw new Error('must never duplicate')},86400,fingerprint);
    console.log('CHECKOUT_ATOMIC_REAL_MONGO_LOAD',JSON.stringify({
      attempted:1000,orderCreates:actualCreates,orders:count,replayId:replay.id,
      accepted:admitted.length,processingOrRejected:rejected.length,
      unexpected:unexpected.length,wallMs:Date.now()-started,
    }));
    expect(actualCreates).toBe(1);
    expect(count).toBe(1);
    expect(replay).toEqual({success:true,id:'single-order'});
    expect(unexpected).toHaveLength(0);
  },60000);
  it('1,000 concurrent submissions converge on one order, one customer and no inventory debit', async () => {
    vi.stubEnv('DATABASE_PROVIDER', 'mongodb');
    vi.stubEnv('VERCEL_ENV', 'development');
    vi.stubEnv('ORDER_ACCESS_TOKEN_SECRET', randomUUID());
    try {
      await db.collection('unified_products').insertOne({ ...product });
      fixture.connection.mockResolvedValue({ db, client });
      const body = payload(), key = randomUUID();
      await db.collection('square_catalog_items').insertOne({ ...product });
      const variant = product.variations[0].id;
      const mapped = () => verifyOrderMapping(db, product.id, variant, product.id);
      expect(await mapped()).toBe(true);
      // Both documented nested alias shapes are real catalog representations.
      for (const squareData of [
        { catalogObjectId: product.id, variationId: variant },
        { itemId: product.id, catalogObjectId: variant, variationId: variant },
      ]) {
        await db.collection('unified_products').updateOne({ id: product.id }, { $set: { squareData } });
        expect(await mapped()).toBe(true);
      }
      for (const table of ['unified_products', 'square_catalog_items']) {
        const conflict = await db.collection(table).insertOne({ id: 'OTHER', squareData: { variationId: variant } });
        expect(await mapped()).toBe(false);
        await db.collection(table).deleteOne({ _id: conflict.insertedId });
      }
      expect(await mapped()).toBe(true);
      const results = await Promise.all(Array.from({ length: 1000 }, () => submit(body, key)));
      const orders = await db.collection('orders').find({ checkoutAttemptKey: key }).toArray();
      expect(orders).toHaveLength(1);
      expect(results.every(r => r.status === 200 && r.order?.id === orders[0].id)).toBe(true);
      expect(await db.collection('customers').countDocuments()).toBe(1);
      expect(await db.collection('inventory').countDocuments()).toBe(0);
      expect(await db.collection('checkout_stock_claims').countDocuments()).toBe(0);
      expect(await submit({ ...body, customer: { ...body.customer, email: 'other@example.invalid' } }, key))
        .toMatchObject({ status: 409, code: 'CHECKOUT_ATTEMPT_CONFLICT' });
    } finally {
      fixture.connection.mockReset();
      vi.unstubAllEnvs();
    }
  }, 90000);
  it('allows one of 24 buyers to dispatch for a single unit and preserves an uncertain result', async () => {
    vi.stubEnv('DATABASE_PROVIDER', 'mongodb');
    vi.stubEnv('VERCEL_ENV', 'development');
    vi.stubEnv('SQUARE_ENVIRONMENT', 'sandbox');
    vi.stubEnv('SQUARE_LOCATION_ID', locationId);
    vi.stubEnv('ORDER_ACCESS_TOKEN_SECRET', randomUUID());
    const paymentDb = client.db('tog_payment_cert_' + randomUUID().replaceAll('-', ''));
    try {
      fixture.connection.mockResolvedValue({ db: paymentDb, client });
      for (const table of ['unified_products', 'square_catalog_items']) {
        await paymentDb.collection(table).insertOne({ ...product });
      }
      const inventory = paymentDb.collection('inventory');
      const claims = paymentDb.collection('checkout_stock_claims');
      const orders = paymentDb.collection('orders');
      const filter = { productId: product.id };
      await inventory.insertOne({ ...filter, currentStock: 1, stockSource: 'square_inventory_rest',
        stockVerifiedAt: new Date(), stockVerified: true, isActive: true });

      // A provider decline is definite. Release the original claim exactly
      // once and assign a new key only for a later intentional attempt.
      const buyer = await createTestBuyer();
      fixture.payment.mockResolvedValueOnce({ success: false, errors: [{ code: 'CARD_DECLINED' }] });
      expect(await pay(buyer)).toMatchObject({ status: 400, code: 'CARD_DECLINED' });
      expect((await inventory.findOne(filter))?.currentStock).toBe(1);
      expect((await claims.findOne({ orderId: buyer.id }))?.status).toBe('released');
      expect((await orders.findOne({ id: buyer.id }))?.paymentAttemptNumber).toBe(1);

      fixture.payment.mockClear();
      fixture.payment.mockResolvedValue({ success: false, errors: [{ code: 'TIMEOUT' }] });
      const buyers = await Promise.all(Array.from({ length: 24 }, createTestBuyer));
      const results = await Promise.all(buyers.map(pay));
      expect(fixture.payment).toHaveBeenCalledTimes(1);
      expect(results.filter(r => r.code === 'PAYMENT_RECONCILIATION_REQUIRED')).toHaveLength(1);
      expect(results.filter(r => r.code === 'INVENTORY_UNAVAILABLE')).toHaveLength(23);
      const held = await claims.findOne({ status: 'reserved' });
      expect(await claims.countDocuments({ status: 'reserved' })).toBe(1);
      expect((await inventory.findOne(filter))?.currentStock).toBe(0);
      const pending = await orders.findOne({ id: held?.orderId });
      expect(pending?.paymentIdempotencyKey).toBe(fixture.payment.mock.calls[0][0].idempotencyKey);
      const winner = buyers.find(order => order.id === held?.orderId);
      expect((await pay(winner)).success).toBe(false);
      expect(fixture.payment).toHaveBeenCalledTimes(1);
      expect((await inventory.findOne(filter))?.currentStock).toBe(0);
    } finally {
      fixture.connection.mockReset();
      fixture.payment.mockReset();
      vi.unstubAllEnvs();
      await paymentDb.dropDatabase();
    }
  }, 90000);
});
