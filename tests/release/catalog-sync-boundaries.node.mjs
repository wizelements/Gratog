import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { fixture, inventoryModule } from '../helpers/catalog-sync-fixture.mjs';
const { syncInventoryWithCatalog: sync, checkInventoryForPayment: admit,
  consumeInventoryForPaidOrder: consume, applyInventorySnapshot: snapshot } = inventoryModule;
const product = { id: 'ITEM', squareId: 'ITEM', name: 'Fixture drink',
  slug: 'fixture-drink', inventoryCount: 99, variations: [{ id: 'VAR', inventoryCount: 99 }] };
const verified = (extra = {}) => ({ source: 'square_catalog_sync', productId: 'ITEM', squareId: 'ITEM', variationIds: ['VAR'],
  currentStock: 2, stockSource: 'square_inventory_rest', stockVerifiedAt: new Date(),
  isActive: true, stockHistory: [{ adjustment: 2, reason: 'fixture' }], ...extra });
const cart = [{ id: 'ITEM', quantity: 1 }];
const paid = { orderId: 'ORDER', items: cart };

test('catalog sync cannot restore a paid debit between discovery and write, including replay', async t => {
  const f = await fixture(t, [verified()]);
  f.state.beforeWrite = async () => { await consume(f.db, paid); };
  await sync(f.db, [product]);
  await sync(f.db, [product]);
  assert.equal((await f.row()).currentStock, 1);
  assert.equal((await f.row()).stockHistory.length, 2);
  assert.equal((await consume(f.db, paid)).skipped, true);
  assert.equal((await f.row()).currentStock, 1);
});

test('webhook invalidation between discovery and write stays unavailable', async t => {
  const f = await fixture(t, [verified()]);
  f.state.beforeWrite = stock => stock.updateOne({ productId: 'ITEM' }, {
    $set: { stockSource: 'square_inventory_webhook_unverified', stockVerifiedAt: null },
  });
  await sync(f.db, [product]);
  assert.equal((await f.row()).stockVerifiedAt, null);
  assert.equal((await admit(f.db, cart)).valid, false);
  assert.equal((await snapshot(f.db, [product]))[0].checkoutReady, false);
});

test('catalog identity change invalidates evidence without overwriting a concurrent debit', async t => {
  const f = await fixture(t, [verified({ variationIds: ['OLD'] })]);
  f.state.beforeWrite = stock => stock.updateOne({ productId: 'ITEM' }, { $inc: { currentStock: -1 } });
  await sync(f.db, [product]);
  const row = await f.row();
  assert.equal(row.currentStock, 1);
  assert.deepEqual(row.variationIds, ['VAR']);
  assert.equal(row.stockSource, 'unverified');
  assert.equal(row.stockVerifiedAt, null);
});

test('concurrent identity or archive change is rejected, never silently reverted', async t => {
  for (const change of [{ squareId: 'OTHER' }, { variationIds: ['OTHER'] }, { isActive: false }]) {
    const f = await fixture(t, [verified()]);
    f.state.beforeWrite = stock => stock.updateOne({ productId: 'ITEM' }, { $set: change });
    await assert.rejects(sync(f.db, [product]), /CATALOG_INVENTORY_CONFLICT_RETRY/);
    for (const [key, value] of Object.entries(change)) assert.deepEqual((await f.row())[key], value);
    assert.equal((await f.events()).length, 0);
    await sync(f.db, [product]); // Fresh discovery safely retries and invalidates.
    assert.equal((await f.row()).stockVerifiedAt, null);
  }
});

test('insert-only initialization cannot overwrite a row inserted after discovery', async t => {
  const f = await fixture(t);
  const inserted = verified({ squareId: 'OTHER', variationIds: ['OTHER'], currentStock: 1 });
  f.state.beforeWrite = stock => stock.insertOne(inserted);
  await assert.rejects(sync(f.db, [product]), /CATALOG_INVENTORY_CONFLICT_RETRY/);
  const row = await f.row();
  for (const key of ['currentStock', 'squareId', 'variationIds', 'stockVerifiedAt']) {
    assert.deepEqual(row[key], inserted[key]);
  }
});

test('fresh catalog row stays unknown and default sync retains omitted history', async t => {
  const f = await fixture(t, [verified({ productId: 'OMITTED' })]);
  await sync(f.db, [product]);
  const row = await f.row();
  assert.equal(row.currentStock, null);
  assert.equal(row.stockSource, 'unverified');
  assert.equal(row.stockVerifiedAt, null);
  assert.equal((await f.row('OMITTED')).currentStock, 2);
  assert.equal((await admit(f.db, cart)).valid, false);
});

test('same identity in a different variation order preserves concurrent verification', async t => {
  const f = await fixture(t, [verified({ variationIds: ['B', 'VAR'] })]);
  const verifiedAt = new Date();
  f.state.beforeWrite = stock => stock.updateOne({ productId: 'ITEM' }, {
    $set: { currentStock: 1, stockVerifiedAt: verifiedAt },
  });
  await sync(f.db, [{ ...product, variations: [{ id: 'VAR' }, { id: 'B' }] }]);
  assert.equal((await f.row()).currentStock, 1);
  assert.deepEqual((await f.row()).stockVerifiedAt, verifiedAt);
});

test('missing legacy identity and reactivated rows require fresh verification', async t => {
  for (const extra of [{ squareId: undefined, variationIds: undefined }, { isActive: false }]) {
    const row = verified(extra);
    for (const key of Object.keys(row)) if (row[key] === undefined) delete row[key];
    const f = await fixture(t, [row]);
    await sync(f.db, [product]);
    assert.equal((await f.row()).currentStock, 2);
    assert.equal((await f.row()).stockVerifiedAt, null);
  }
});

test('prune is explicit, archives without deleting history, and rejects an empty feed', async t => {
  const f = await fixture(t, [verified({ productId: 'OMITTED' })]);
  await assert.rejects(sync(f.db, [], { pruneMissing: true }), /REFUSE_EMPTY_CATALOG_ARCHIVE/);
  await sync(f.db, [product], { pruneMissing: true });
  const row = await f.row('OMITTED');
  assert.equal(row.isActive, false);
  assert.equal(row.stockVerifiedAt, null);
  assert.equal(row.currentStock, 2);
  assert.equal(row.stockHistory.length, 1);
});

test('write failure propagates without publishing a successful reconciliation event', async t => {
  const f = await fixture(t, [verified()]);
  f.state.failWrite = true;
  await assert.rejects(sync(f.db, [product]), /injected write failure/);
  assert.equal((await f.events()).length, 0);
});

test('payment read boundary aggregates duplicate lines and denies unsafe evidence', async t => {
  const good = await fixture(t, [verified({ currentStock: 1 })]);
  assert.equal((await admit(good.db, [...cart, ...cart])).valid, false);
  for (const extra of [{ currentStock: 0 }, { currentStock: -1 }, { currentStock: 1.5 },
    { currentStock: '2' }, { currentStock: true }, { currentStock: Number.MAX_SAFE_INTEGER + 1 }, { isActive: false },
    { stockVerifiedAt: null }, { stockVerifiedAt: new Date(Date.now() - 16 * 60_000) },
    { stockSource: 'square_inventory_webhook_unverified' }]) {
    const f = await fixture(t, [verified(extra)]);
    assert.equal((await admit(f.db, cart)).valid, false);
  }
  assert.equal((await admit((await fixture(t)).db, cart)).valid, false);
});

test('known release blocker: two last-unit admissions are reads, not reservations', async t => {
  const f = await fixture(t, [verified({ currentStock: 1 })]);
  const admissions = await Promise.all([admit(f.db, cart), admit(f.db, cart)]);
  assert.equal(admissions.filter(result => result.valid).length, 2);
  assert.equal((await f.row()).currentStock, 1);
  await consume(f.db, paid);
  await assert.rejects(consume(f.db, { ...paid, orderId: 'OTHER_ORDER' }), /Insufficient inventory/);
  assert.equal((await f.row()).currentStock, 0);
  // No provider contacted: demonstrates why post-charge debit cannot prevent two charges.
});

test('duplicate balances stay unknown in the menu and are refused before payment in either order', async () => {
  const revoked = verified({ stockVerified: false });
  for (const rows of [[verified(), verified()], [verified(), revoked], [revoked, verified()]]) {
    // Reproduce a legacy read without the fixture database's unique index.
    const cursor = { project: () => cursor, toArray: async () => rows };
    const db = { collection: () => ({ find: () => cursor }) };
    const [listing] = await snapshot(db, [product]);
    assert.equal(listing.checkoutReady, false);
    assert.equal(listing.currentStock, null);
    assert.equal((await admit(db, cart)).valid, false);
  }
});
