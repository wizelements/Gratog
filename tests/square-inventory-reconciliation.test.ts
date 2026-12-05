import { describe, it, expect, vi } from 'vitest';
import { syncInventoryWithCatalog, checkInventoryForPayment } from '@/lib/custom-inventory';

function fakeDb(existing: any[] = []) {
  const writes: any[] = [];
  const deletes: any[] = [];
  const inventory = {
    find: vi.fn(() => ({
      toArray: async () => existing,
      project: () => ({ toArray: async () => existing }),
    })),
    bulkWrite: vi.fn(async (operations: any[]) => {
      writes.push(...operations);
      return {
        matchedCount: operations.filter(op => !op.updateOne.upsert).length,
        upsertedCount: operations.filter(op => op.updateOne.upsert).length,
      };
    }),
    deleteMany: vi.fn(async (filter: any) => { deletes.push(filter); return { deletedCount: 0 }; }),
  };
  const inventory_events = { insertOne: vi.fn(async () => ({})) };
  const db = { collection: (name: string) =>
    name === 'inventory' ? inventory : name === 'inventory_events' ? inventory_events : null };
  return { db, writes, deletes, inventory };
}
const sample = {
  id: 'SQUARE_ITEM_A', squareId: 'SQUARE_ITEM_A', name: 'Calm Waters', slug: 'calm-waters',
  inventoryCount: 47,
  variations: [{ id: 'SQUARE_VAR_A', inventoryCount: 47 }],
};

describe('inventory catalog reconciliation must not invent checkout stock', () => {
  it('does not import catalog count into a fresh stock ledger or prune absent rows', async () => {
    const { db, writes, deletes } = fakeDb();
    await syncInventoryWithCatalog(db, [sample]);
    expect(writes).toHaveLength(1);
    const update = writes[0].updateOne.update;
    expect(update.$setOnInsert.currentStock).toBeNull();
    expect(update.$setOnInsert.stockSource).toBe('unverified');
    expect(update.$setOnInsert.stockVerifiedAt).toBeNull();
    expect(deletes).toHaveLength(0);
  });
  it('invalidates old verification when a catalog variation ID changes', async () => {
    const { db, writes } = fakeDb([{
      productId: 'SQUARE_ITEM_A', squareId: 'SQUARE_ITEM_A', variationIds: ['OLD_VAR'],
      currentStock: 12, stockSource: 'square_inventory_rest', stockVerifiedAt: new Date().toISOString(),
    }]);
    await syncInventoryWithCatalog(db, [sample]);
    expect(writes[0].updateOne.update.$set).not.toHaveProperty('currentStock');
    expect(writes[0].updateOne.update.$set.stockVerifiedAt).toBeNull();
    expect(writes[0].updateOne.update.$set.stockSource).toBe('unverified');
  });
  it('payment admission fails closed when stock source is a webhook notice', async () => {
    const { db } = fakeDb([{
      productId: 'SQUARE_ITEM_A', currentStock: 47,
      stockSource: 'square_inventory_webhook_unverified',
      stockVerifiedAt: new Date().toISOString(),
    }]);
    const result = await checkInventoryForPayment(db, [{ id: 'SQUARE_ITEM_A', quantity: 1 }]);
    expect(result.valid).toBe(false);
  });
});
