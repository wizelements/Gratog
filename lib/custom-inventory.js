import { logger } from '@/lib/logger';
import { connectToDatabase } from '@/lib/db-optimized';
import { commitCheckoutInventory } from '@/lib/checkout/stock-reservation';
import { openTursoPreview, tursoPreviewSelected } from '@/lib/checkout/turso-preview-runtime.mjs';
import { applyTursoInventorySnapshot, checkTursoInventoryForPayment, TursoInventoryError } from '@/lib/inventory/turso-inventory.mjs';
import { commitTursoCheckoutInventory } from '@/lib/checkout/turso-commerce.mjs';

export const INVENTORY_COLLECTION = 'inventory';
export const INVENTORY_EVENTS_COLLECTION = 'inventory_events';

// Never infer saleable stock from a code default. Only a merchant-approved
// capacity or actual provider count can authorize payment.
const DEFAULT_STOCK = 0;
const DEFAULT_LOW_STOCK_THRESHOLD = Number(process.env.DEFAULT_LOW_STOCK_THRESHOLD || 5);

// Square POS sales can happen outside the website: a stock read expires.
// Merchant-verified physical counts are also time-bounded.
function verifiedInventoryRow(row) {
  if (!row || row.isActive === false || row.stockVerified === false) return false;
  const verifiedAt = new Date(row?.stockVerifiedAt || 0).getTime();
  const age = Date.now() - verifiedAt;
  const ttl = row?.stockSource === 'square_inventory_rest' ? 15 * 60 * 1000
    : row?.stockSource === 'merchant_physical_count' ? 12 * 60 * 60 * 1000 : 0;
  return ttl > 0 && Number.isFinite(verifiedAt) && age >= 0 && age <= ttl;
}

function normalizeOrderItem(item) {
  const productId = item?.id || item?.productId || item?.squareId;
  const quantity = Number(item?.quantity || 0);

  return {
    productId,
    quantity,
    name: item?.name || 'Unknown product',
    variationId: item?.variationId || item?.catalogObjectId || null,
  };
}

export async function syncInventoryWithCatalog(db, products, options = {}) {
  if (tursoPreviewSelected()) throw new TursoInventoryError('TURSO_CATALOG_STOCK_SYNC_NOT_CERTIFIED', 503);
  // Catalog sync is not permission to delete historical inventory ledgers.
  const pruneMissing = options.pruneMissing === true;
  const source = options.source || 'square_catalog_sync';
  const now = new Date();

  if (!Array.isArray(products)) {
    throw new Error('products must be an array');
  }

  const productIds = products
    .map((product) => product?.id)
    .filter(Boolean);

  const existingInventory = await db.collection(INVENTORY_COLLECTION)
    .find({ productId: { $in: productIds } })
    .toArray();

  const existingMap = new Map(existingInventory.map((item) => [item.productId, item]));

  const existingOperations = [];
  const insertOperations = [];
  for (const product of products.filter((product) => product?.id)) {
    const existing = existingMap.get(product.id);
    const primaryVariation = product.variations?.[0] || {};
    const variationIds = (product.variations || []).map(v => v.id).filter(Boolean);
    const squareId = product.squareId || product.id;
    const metadata = {
      productName: product.name,
      productSlug: product.slug || null,
      squareId,
      variationIds,
      lowStockThreshold: existing?.lowStockThreshold
        ?? primaryVariation.inventoryAlertThreshold
        ?? DEFAULT_LOW_STOCK_THRESHOLD,
      isActive: true,
      lastCatalogSyncAt: now,
      updatedAt: now,
    };

    if (existing) {
      const previousVariationIds = Array.isArray(existing.variationIds) ? existing.variationIds : [];
      const identityChanged = existing.squareId !== squareId ||
        JSON.stringify([...previousVariationIds].sort()) !== JSON.stringify([...variationIds].sort());
      // Never copy stock or verification from the discovery snapshot: a paid
      // debit, fresh readback or webhook invalidation may already have changed it.
      if (identityChanged || existing.isActive === false) {
        metadata.stockSource = 'unverified';
        metadata.stockVerifiedAt = null;
        metadata.stockVerified = false;
      }
      // Reject concurrent identity/archive changes rather than applying stale
      // metadata to a different verified SKU. A fresh sync can safely retry.
      const filter = { productId: product.id, _id: existing._id };
      for (const key of ['squareId', 'variationIds', 'isActive']) {
        filter[key] = Object.hasOwn(existing, key) ? existing[key] : { $exists: false };
      }
      existingOperations.push({ updateOne: { filter, update: { $set: metadata }, upsert: false } });
    } else {
      // All fields are insert-only: another writer can register this product
      // after discovery. Never overwrite its balance, identity or verification.
      insertOperations.push({
        updateOne: {
          filter: { productId: product.id },
          update: { $setOnInsert: {
            ...metadata,
            productId: product.id,
            currentStock: null,
            stockSource: 'unverified',
            stockVerifiedAt: null,
            source,
            createdAt: now,
            lastRestocked: now,
            stockHistory: [{
              date: now,
              adjustment: 0,
              reason: 'Catalog row registered; stock unknown pending provider and physical reconciliation',
              adjustedBy: 'system',
            }],
          } },
          upsert: true,
        },
      });
    }
  }

  if (existingOperations.length > 0) {
    const result = await db.collection(INVENTORY_COLLECTION).bulkWrite(existingOperations, { ordered: false });
    // Count this batch separately: matching an insert-only upsert must not mask
    // a missed compare-and-set. Partial writes are safe to replay after reread.
    if (result.matchedCount !== existingOperations.length) {
      throw new Error('CATALOG_INVENTORY_CONFLICT_RETRY');
    }
  }
  if (insertOperations.length > 0) {
    const result = await db.collection(INVENTORY_COLLECTION).bulkWrite(insertOperations, { ordered: false });
    if (result.upsertedCount !== insertOperations.length) {
      throw new Error('CATALOG_INVENTORY_CONFLICT_RETRY');
    }
  }
  const syncedCount = existingOperations.length + insertOperations.length;

  let prunedCount = 0;
  if (pruneMissing) {
    const pruneQuery = productIds.length > 0
      ? { source, reservedUntil: { $exists: false }, productId: { $nin: productIds } }
      : {};
    if (productIds.length === 0) throw new Error('REFUSE_EMPTY_CATALOG_ARCHIVE');
    // Never erase inventory, paid-order debits or audit history on a feed refresh.
    const pruneResult = await db.collection(INVENTORY_COLLECTION).updateMany(pruneQuery, {
      $set: { isActive: false, stockSource: 'unverified', stockVerifiedAt: null, updatedAt: now },
    });
    prunedCount = pruneResult.modifiedCount || 0;
  }

  if (syncedCount > 0 || prunedCount > 0) {
    await db.collection(INVENTORY_EVENTS_COLLECTION).insertOne({
      type: 'catalog_reconcile',
      syncedProducts: syncedCount,
      prunedProducts: prunedCount,
      source,
      createdAt: now,
    });
  }

  return {
    synced: syncedCount,
    pruned: prunedCount,
  };
}

// Legacy collections may lack a unique productId index. Never let result
// order decide which balance a customer sees or can spend.
function uniqueBalances(rows) {
  const byProduct = new Map();
  for (const row of rows) {
    byProduct.set(row.productId, byProduct.has(row.productId) ? null : row);
  }
  return byProduct;
}

export async function applyInventorySnapshot(db, products) {
  if (tursoPreviewSelected()) return applyTursoInventorySnapshot(await openTursoPreview(), products);
  if (!Array.isArray(products) || products.length === 0) {
    return [];
  }

  const productIds = products.map((product) => product.id).filter(Boolean);
  if (productIds.length === 0) {
    return products;
  }

  const inventoryItems = await db.collection(INVENTORY_COLLECTION)
    .find({ productId: { $in: productIds } })
    .project({ productId: 1, currentStock: 1, lowStockThreshold: 1, stockVerified: 1, stockSource: 1, stockVerifiedAt: 1, isActive: 1 })
    .toArray();

  const inventoryMap = uniqueBalances(inventoryItems);

  return products.map((product) => {
    const inventory = inventoryMap.get(product.id);
    const stockVerified = verifiedInventoryRow(inventory);
    const currentStock = stockVerified ? inventory.currentStock : null;
    const allowsPreorder = product.preorderOnly === true ||
      product.acceptsPreorders === true || product.isPreorder === true;
    if (!stockVerified || !Number.isSafeInteger(currentStock) || currentStock < 0) {
      return {
        ...product,
        stock: null,
        currentStock: null,
        inventoryVerified: false,
        inStock: false,
        checkoutReady: false,
        checkoutUnavailableReason: 'Physical inventory has not been verified for checkout. Ask about the next batch.',
        availability: 'unknown',
        purchaseStatus: allowsPreorder ? 'preorder' : 'out_of_stock',
        isPreorder: allowsPreorder,
      };
    }
    return {
      ...product,
      stock: currentStock,
      currentStock,
      inventoryVerified: true,
      stockSource: inventory.stockSource,
      stockVerifiedAt: inventory.stockVerifiedAt,
      lowStockThreshold: Number(inventory.lowStockThreshold || DEFAULT_LOW_STOCK_THRESHOLD),
      inStock: currentStock > 0,
      checkoutReady: currentStock > 0 && product.checkoutReady !== false,
      availability: currentStock > 0 ? 'in_stock' : 'out_of_stock',
      purchaseStatus: product.preorderOnly === true ? 'preorder' :
        currentStock > 0 ? 'in_stock' : allowsPreorder ? 'preorder' : 'out_of_stock',
      isPreorder: Boolean(product.preorderOnly === true || (currentStock <= 0 && allowsPreorder)),
    };
  });
}

/**
 * Read-only, fail-closed stock admission BEFORE contacting the payment processor.
 * A negative stock balance or absent inventory record is not permission to
 * charge a customer for a future batch. Bounded inventory must be configured
 * first; confirmed future-batch requests use the no-charge inquiry workflow.
 *
 * This check cannot eliminate a race with another concurrent purchase:
 * true no-oversell certification requires an atomic stock reservation lease.
 */
export async function checkInventoryForPayment(db, items) {
  if (tursoPreviewSelected()) return checkTursoInventoryForPayment(await openTursoPreview(), items);
  const quantities = new Map();
  for (const raw of Array.isArray(items) ? items : []) {
    const item = normalizeOrderItem(raw);
    if (!item.productId || !Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      return { valid: false, code: 'INVALID_ORDER_ITEMS' };
    }
    const count = (quantities.get(item.productId) || 0) + item.quantity;
    if (!Number.isSafeInteger(count)) return { valid: false, code: 'INVALID_ORDER_ITEMS' };
    quantities.set(item.productId, count);
  }
  if (quantities.size === 0) return { valid: false, code: 'INVALID_ORDER_ITEMS' };
  const docs = await db.collection(INVENTORY_COLLECTION)
    .find({ productId: { $in: [...quantities.keys()] } })
    .project({ productId: 1, currentStock: 1, stockVerified: 1, stockVerifiedAt: 1, stockSource: 1, isActive: 1 })
    .toArray();
  const balances = uniqueBalances(docs);
  for (const [productId, quantity] of quantities) {
    const row = balances.get(productId);
    const available = verifiedInventoryRow(row) ? row.currentStock : null;
    if (!Number.isSafeInteger(available) || available < quantity) {
      return { valid: false, code: 'INVENTORY_UNAVAILABLE', productId };
    }
  }
  return { valid: true };
}

export async function consumeInventoryForPaidOrder(db, payload) {
  if (tursoPreviewSelected()) {
    if (payload?.requireReservation !== true) throw new TursoInventoryError('TURSO_CHECKOUT_RESERVATION_REQUIRED', 503);
    const result = await commitTursoCheckoutInventory(await openTursoPreview(), payload.orderId, payload.actor || 'system');
    if (!result.managed) throw new TursoInventoryError('TURSO_PAID_ORDER_RESERVATION_MISSING', 503);
    return { success: true, debited: result.debited, skipped: result.skipped };
  }
  const now = new Date();
  const orderId = payload?.orderId;
  const orderNumber = payload?.orderNumber || orderId;
  const actor = payload?.actor || 'system';
  const items = (payload?.items || [])
    .map(normalizeOrderItem)
    .filter((item) => item.productId && item.quantity > 0);

  if (!orderId || items.length === 0) {
    return { success: false, debited: 0, reason: 'missing_order_or_items' };
  }

  if (payload?.requireReservation) {
    const { client } = await connectToDatabase();
    const result = await commitCheckoutInventory(db, client, orderId, actor);
    // Do not apply legacy post-charge inventory subtraction to a checkout
    // order with no mandatory pre-charge claim. That would charge first and
    // oversell under concurrency. Reconciliation/refund is required instead.
    if (!result.managed) {
      throw new Error('Captured payment missing mandatory checkout stock claim; reconcile/refund required');
    }
    return { success: true, debited: result.debited, skipped: result.skipped };
  }

  const alreadyProcessed = await db.collection(INVENTORY_EVENTS_COLLECTION).findOne({
    type: 'order_debit',
    orderId,
  });

  if (alreadyProcessed) {
    return { success: true, debited: 0, skipped: true, reason: 'already_processed' };
  }

  for (const item of items) {
    const result = await db.collection(INVENTORY_COLLECTION).findOneAndUpdate(
      {
        productId: item.productId,
        currentStock: { $gte: item.quantity },
      },
      {
        $inc: { currentStock: -item.quantity },
        $set: { updatedAt: now },
        $push: {
          stockHistory: {
            date: now,
            adjustment: -item.quantity,
            reason: `Order ${orderNumber} paid`,
            adjustedBy: actor,
          },
        },
      },
      { returnDocument: 'after', includeResultMetadata: true }
    );

    if (!result.value) {
      logger.warn('Inventory', 'Insufficient inventory for paid order item', {
        orderId,
        productId: item.productId,
        requested: item.quantity,
      });
      throw new Error(`Insufficient inventory for product ${item.productId}`);
    }
  }

  await db.collection(INVENTORY_EVENTS_COLLECTION).insertOne({
    type: 'order_debit',
    orderId,
    orderNumber,
    actor,
    items,
    createdAt: now,
  });

  return { success: true, debited: items.length, skipped: false };
}

export async function restockInventoryForCancelledOrder(db, payload) {
  if (tursoPreviewSelected()) throw new TursoInventoryError('TURSO_USE_VERIFIED_ORDER_CANCELLATION', 503);
  const now = new Date();
  const orderId = payload?.orderId;
  const orderNumber = payload?.orderNumber || orderId;
  const actor = payload?.actor || 'admin';
  const items = (payload?.items || [])
    .map(normalizeOrderItem)
    .filter((item) => item.productId && item.quantity > 0);

  if (!orderId || items.length === 0) {
    return { success: false, restocked: 0, reason: 'missing_order_or_items' };
  }

  const alreadyRestocked = await db.collection(INVENTORY_EVENTS_COLLECTION).findOne({
    type: 'order_credit',
    orderId,
  });

  if (alreadyRestocked) {
    return { success: true, restocked: 0, skipped: true, reason: 'already_processed' };
  }

  const operations = items.map((item) => ({
    updateOne: {
      filter: { productId: item.productId },
      update: {
        $inc: { currentStock: item.quantity },
        $set: { updatedAt: now, stockSource: 'unverified', stockVerifiedAt: null, stockVerified: false },
        $setOnInsert: {
          productId: item.productId,
          productName: item.name,
          source: 'order_restock',
          createdAt: now,
          lowStockThreshold: DEFAULT_LOW_STOCK_THRESHOLD,
          stockHistory: [],
          lastRestocked: now,
        },
        $push: {
          stockHistory: {
            date: now,
            adjustment: item.quantity,
            reason: `Order ${orderNumber} cancelled`,
            adjustedBy: actor,
          },
        },
      },
      upsert: true,
    },
  }));

  await db.collection(INVENTORY_COLLECTION).bulkWrite(operations, { ordered: false });
  await db.collection(INVENTORY_EVENTS_COLLECTION).insertOne({
    type: 'order_credit',
    orderId,
    orderNumber,
    actor,
    items,
    createdAt: now,
  });

  return { success: true, restocked: items.length, skipped: false };
}
