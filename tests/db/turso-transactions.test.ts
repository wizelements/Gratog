import { expect, it } from 'vitest';
import { getDb, getClient } from '../setup/db.setup';

it('rolls back inventory and order changes together on duplicate checkout', async () => {
  const orders = getDb().collection('orders');
  const stock = getDb().collection('stock');
  await orders.createIndex({ checkoutRequestId: 1 }, { unique: true });
  await orders.insertOne({ checkoutRequestId: 'previous' });
  await stock.insertOne({ _id: 'sku', quantity: 1 });
  const session = getClient().startSession();
  await expect(session.withTransaction(async () => {
    await stock.updateOne({ _id: 'sku' }, { $inc: { quantity: -1 } });
    await orders.insertOne({ checkoutRequestId: 'previous' });
  })).rejects.toMatchObject({ code: 11000 });
  expect((await stock.findOne({ _id: 'sku' })).quantity).toBe(1);
  expect(await orders.countDocuments({})).toBe(1);
});

it('changes only the selected inventory item and preserves date types', async () => {
  const stock = getDb().collection('dailyinventories');
  const day = new Date('2026-12-20T00:00:00Z');
  await stock.insertOne({ date: day, notes: day.toISOString(), items: [
    { productId: 'a', soldCount: 5, isSoldOut: true },
    { productId: 'b', soldCount: 2, isSoldOut: true }
  ] });
  await stock.updateOne({ date: day, items: { $elemMatch: { productId: 'b' } } },
    { $inc: { 'items.$.soldCount': -1 }, $set: { 'items.$.isSoldOut': false } });
  const result = await stock.findOne({ date: day });
  expect(result.date).toEqual(day);
  expect(result.notes).toBe(day.toISOString());
  expect(result.items).toEqual([
    { productId: 'a', soldCount: 5, isSoldOut: true },
    { productId: 'b', soldCount: 1, isSoldOut: false }
  ]);
});
