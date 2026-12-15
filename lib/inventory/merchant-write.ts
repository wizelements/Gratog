import { createHash } from 'node:crypto';
import type { Db, MongoClient } from 'mongodb';

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

export function balanceRevision(row: Record<string, any>) {
  return digest([row._id, row.productId, row.currentStock, row.stockVerified, row.stockSource,
    row.stockVerifiedAt, row.isActive, row.updatedAt, row.lastCheckoutReservationOrderId, row.lastStaffWrite]);
}

type Input = {
  productId: string; actor: string; reason: string; value: number; first: boolean;
  key: string | null; revision: string | null;
};
export class BalanceConflict extends Error {}

// The list returns an opaque row revision. A retry reuses the key and revision.
// Both the catalog projection and audit receipt commit with the balance.
export async function recordMerchantWrite(db: Db, client: MongoClient, input: Input) {
  const { productId, actor, reason, value, first, key, revision } = input;
  if (!key || !/^[A-Za-z0-9:_-]{12,120}$/.test(key) || !revision || !/^[a-f0-9]{64}$/.test(revision) ||
      !actor || !productId || !Number.isSafeInteger(value) || !reason.trim() || reason.length > 500 ||
      (first ? value < 0 || value > 1000000 || reason.trim().length < 8 : !value || Math.abs(value) > 10000)) {
    throw new BalanceConflict('Missing or invalid count, revision or retry key. Refresh inventory.');
  }
  const _id = 'staff:' + digest(key);
  const fingerprint = digest([productId, actor, reason, value, first, revision]);
  const receipts = db.collection<{_id: string; fingerprint: string; result: Record<string, unknown>}>('inventory_events');
  const session = client.startSession();
  try {
    return await session.withTransaction(async () => {
      const prior = await receipts.findOne({ _id }, { session });
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new BalanceConflict('This retry has different terms.');
        return { ...prior.result, replayed: true };
      }
      const inventory = db.collection('inventory');
      const catalog = db.collection('unified_products');
      const rows = await inventory.find({ productId }, { session }).limit(2).toArray();
      const products = await catalog.find({ id: productId }, { session }).limit(2).toArray();
      const row = rows[0], product = products[0];
      if (rows.length !== 1 || products.length !== 1 || row.isActive === false ||
          product.isArchived || product.squareIsArchived || product.is_archived || product.isActive === false ||
          balanceRevision(row) !== revision || (row.stockVerified === true) === first) {
        throw new BalanceConflict('Balance changed, ambiguous or unavailable. Refresh and reconcile.');
      }
      if (await db.collection('checkout_stock_claims').findOne(
        { status: 'reserved', 'items.productId': productId }, { session })) {
        throw new BalanceConflict('Reconcile open checkout reservations first.');
      }
      const before = row.currentStock;
      const stock = first ? value : before + value;
      if ((!first && (!Number.isSafeInteger(before) || before < 0)) || !Number.isSafeInteger(stock) || stock < 0) {
        throw new BalanceConflict('Insufficient or invalid balance.');
      }
      const now = new Date();
      const change = { currentStock: stock, updatedAt: now, updatedBy: actor, lastStaffWrite: _id,
        ...first ? { stockVerified: true, stockSource: 'merchant_physical_count', stockVerifiedAt: now,
          lastVerifiedAt: now, verifiedBy: actor, productName: product.name, isActive: true }
          : value > 0 ? { lastRestocked: now } : {} };
      const history = { date: now, previousStock: before ?? null, newStock: stock,
        adjustment: first ? null : value, reason, adjustedBy: actor, eventId: _id };
      const saved = await inventory.updateOne({ _id: row._id, productId },
        { $set: change, $push: { stockHistory: history } } as any, { session });
      const low = stock <= (row.lowStockThreshold ?? 5);
      const mirrored = await catalog.updateOne({ _id: product._id, id: productId },
        { $set: { stock, inStock: stock > 0, lowStock: low, updatedAt: now } }, { session });
      if (saved.matchedCount !== 1 || mirrored.matchedCount !== 1) throw new BalanceConflict('Balance moved.');
      const result = { success: true, productId, previousStock: before ?? null, currentStock: stock,
        newStock: stock, stockVerified: true, isLowStock: low, adjustment: first ? null : value,
        inventorySource: 'merchant_admin', replayed: false };
      const receipt = { _id, fingerprint, result, productId, type: first ? 'merchant_count_verification' : 'merchant_adjustment',
        oldStock: before ?? null, newStock: stock, reason, actor, createdAt: now };
      await receipts.insertOne(receipt, { session });
      return result;
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } finally {
    await session.endSession();
  }
}
