// Exercise the production module unchanged; stub logging and out-of-scope persistence connectors.
import { registerHooks } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/lib/logger') return {
      url: 'data:text/javascript,export const logger = { warn() {}, info() {}, error() {} };',
      shortCircuit: true,
    };
    const stubs = {
      '@/lib/db-optimized': ['connectToDatabase'],
      '@/lib/checkout/stock-reservation': ['commitCheckoutInventory'],
      '@/lib/checkout/turso-preview-runtime.mjs': ['openTursoPreview','tursoPreviewSelected'],
      '@/lib/inventory/turso-inventory.mjs': ['applyTursoInventorySnapshot','checkTursoInventoryForPayment','TursoInventoryError'],
      '@/lib/checkout/turso-commerce.mjs': ['commitTursoCheckoutInventory'],
    };
    if (Object.hasOwn(stubs, specifier)) {
      const source = stubs[specifier].map(name => name === 'tursoPreviewSelected'
        ? 'export const tursoPreviewSelected = () => false;'
        : 'export function ' + name + '(){throw new Error("Unexpected external dependency")};').join(' ');
      return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
    }
    return next(specifier, context);
  },
});
export const inventoryModule = await import('../../lib/custom-inventory.js');
hook.deregister();

// Small Mongo operator test double, NOT proof of real persistence/atomicity.
// The identical behavioral tests can use a disposable localhost Mongo instance.
function matches(row, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if ('$in' in value) return value.$in.includes(row[key]);
      if ('$nin' in value) return !value.$nin.includes(row[key]);
      if ('$exists' in value) return Object.hasOwn(row, key) === value.$exists;
      if ('$gte' in value) return row[key] >= value.$gte;
    }
    return isDeepStrictEqual(row[key], value);
  });
}
function memoryDb() {
  const collections = new Map();
  return { collection(name) {
    if (!collections.has(name)) collections.set(name, []);
    const rows = collections.get(name);
    const update = (filter, changes, options = {}) => {
      let row = rows.find(item => matches(item, filter));
      const found = Boolean(row);
      if (!row && !options.upsert) return { matchedCount: 0, modifiedCount: 0 };
      if (!row) { row = { ...structuredClone(filter), _id: randomUUID() }; rows.push(row); }
      Object.assign(row, structuredClone(changes.$set || {}));
      if (!found) Object.assign(row, structuredClone(changes.$setOnInsert || {}));
      for (const [key, value] of Object.entries(changes.$inc || {})) row[key] = (row[key] || 0) + value;
      for (const [key, value] of Object.entries(changes.$push || {})) (row[key] ||= []).push(structuredClone(value));
      return { matchedCount: found ? 1 : 0, modifiedCount: found ? 1 : 0, upsertedCount: found ? 0 : 1 };
    };
    return {
      find(filter = {}) {
        const cursor = { toArray: async () => structuredClone(rows.filter(row => matches(row, filter))), project: () => cursor };
        return cursor;
      },
      findOne: async (filter) => structuredClone(rows.find(row => matches(row, filter)) || null),
      insertOne: async (row) => { rows.push({ _id: randomUUID(), ...structuredClone(row) }); },
      updateOne: async (filter, changes, options) => update(filter, changes, options),
      updateMany: async (filter, changes) => {
        const ids = rows.filter(row => matches(row, filter)).map(row => row._id);
        for (const id of ids) update({ _id: id }, changes);
        return { modifiedCount: ids.length };
      },
      findOneAndUpdate: async (filter, changes) => {
        const row = rows.find(row => matches(row, filter));
        if (!row) return { value: null };
        update(filter, changes);
        return { value: structuredClone(row) };
      },
      bulkWrite: async (operations) => {
        let matchedCount = 0, upsertedCount = 0;
        for (const { updateOne: op } of operations) {
          const result = update(op.filter, op.update, op);
          matchedCount += result.matchedCount;
          upsertedCount += result.upsertedCount || 0;
        }
        return { matchedCount, upsertedCount };
      },
    };
  } };
}

export async function fixture(t, initial = []) {
  let raw;
  const uri = process.env.CATALOG_SYNC_TEST_MONGO_URI;
  if (uri) {
    // Never accept credentials, a remote database, or an existing database name.
    if (!/^mongodb:\/\/(127\.0\.0\.1|localhost):[0-9]+\/?$/.test(uri)) {
      throw new Error('Only an uncredentialed disposable localhost Mongo service is allowed');
    }
    const { MongoClient } = await import('mongodb');
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    await client.connect();
    raw = client.db('gratog_catalog_sync_test_' + randomUUID().replaceAll('-', ''));
    t.after(async () => { try { await raw.dropDatabase(); } finally { await client.close(); } });
    await raw.collection('inventory').createIndex({ productId: 1 }, { unique: true });
  } else raw = memoryDb();
  const stock = raw.collection('inventory');
  for (const row of initial) await stock.insertOne(row);
  const state = { beforeWrite: null, failWrite: false, writes: [] };
  const db = { collection(name) {
    const collection = raw.collection(name);
    if (name !== 'inventory') return collection;
    return new Proxy(collection, { get(target, key) {
      if (key === 'bulkWrite') return async (operations, options) => {
        state.writes.push(...operations);
        if (state.beforeWrite) {
          const action = state.beforeWrite; state.beforeWrite = null;
          await action(stock);
        }
        if (state.failWrite) throw new Error('injected write failure');
        return target.bulkWrite(operations, options);
      };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    } });
  } };
  return { db, stock, state,
    row: (productId = 'ITEM') => stock.findOne({ productId }),
    events: () => raw.collection('inventory_events').find({}).toArray(),
  };
}
