import { GET as balances } from '@/app/api/admin/inventory/route';
import { PUT as countStock, PATCH as adjustStock } from '@/app/api/admin/inventory/[productId]/route';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { describe, beforeAll, afterAll, expect, it, vi } from 'vitest';
import { MongoClient, type Db } from 'mongodb';
import { GET, POST } from '@/app/api/admin/menus/weekly/route';
import { generateAdminToken } from '@/lib/auth/unified-admin';
import { weeklyLinesAllowed } from '@/lib/menus/weekly-policy';
import { currentLineup, weeklyDetail } from '@/lib/menus/weekly-read';
import { reserveCheckoutInventory } from '@/lib/checkout/stock-reservation';

const uri = process.env.MONGODB_URI || '';
const run = /^mongodb:\/\/127\.0\.0\.1:\d+\/tog_checkout_race_ci\?/.test(uri) ? describe : describe.skip;
let db: Db;
let client: MongoClient;
vi.mock('@/lib/db-optimized', () => ({ connectToDatabase: async () => ({ db, client }) }));

const editor = { id: 'weekly-editor', email: 'weekly@example.invalid', role: 'admin', sessionVersion: 1 };
const csrf = randomUUID();
function request(token = '', input?: object, proof = csrf) {
  return new NextRequest('http://localhost/api/admin/menus/weekly', {
    method: input ? 'POST' : 'GET',
    headers: { cookie: 'admin_token=' + token + '; admin_csrf=' + csrf, 'x-csrf-token': proof },
    body: input && JSON.stringify(input),
  });
}

run('isolated weekly publication, real Mongo transactions and signed sessions', () => {
  let token: string;
  beforeAll(async () => {
    vi.stubEnv('SQUARE_LOCATION_ID', 'LOCAL');
    vi.stubEnv('JWT_SECRET', randomUUID() + randomUUID());
    client = await MongoClient.connect(uri);
    expect((await client.db('admin').command({ hello: 1 })).setName).toBeTruthy();
    db = client.db('tog_weekly_' + randomUUID().replace(/-/g, ''));
    await db.collection('admin_users').insertOne({ ...editor, tokenVersion: 1, isActive: true });
    token = await generateAdminToken(editor);
    for (const [i, name] of ['Orchard', 'Grove'].entries()) {
      const id = String(i + 1).repeat(24);
      await db.collection('unified_products').insertOne({
        id, squareId: id, _squareSyncEnv: 'production', source: 'square_sync', squarePresentAtAllLocations: true,
        name, slug: name.toLowerCase(), category: 'drinks', price: 12, priceCents: 1200, image: '/images/fixture.webp',
        variations: [{ id: String(i + 3).repeat(24), name: '16 oz', priceCents: 1200 }],
        ingredients: [{ name: 'pear' }], description: 'An isolated pear drink fixture.',
        benefitStory: 'Fixture to verify rotating selections.',
      });
      await db.collection('inventory').insertOne({ productId: id, currentStock: 1, isActive: true,
        stockVerified: true, stockVerifiedAt: new Date(), stockSource: 'merchant_physical_count' });
    }
  });
  afterAll(async () => {
    if (db) await db.dropDatabase();
    if (client) await client.close();
    vi.unstubAllEnvs();
  });
  it('refuses anonymous, staff, missing CSRF and revoked sessions at the actual route', async () => {
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request(await generateAdminToken({ ...editor, role: 'staff' })))).status).toBe(401);
    expect((await POST(request(token, {}, ''))).status).toBe(403);
    expect((await GET(request(await generateAdminToken({ ...editor, sessionVersion: 2 })))).status).toBe(401);
    expect(await db.collection('weekly_lineup_audit').countDocuments()).toBe(0);
  });
  it('publishes, retries, conflicts, removes, stops the stale claim, restores, and reads audit history', async () => {
    const read = await GET(request(token));
    expect(read.status).toBe(200);
    expect(read.headers.get('cache-control')).toContain('no-store');
    const { options, eligible } = await read.json();
    expect(eligible).toHaveLength(2);
    const input = { start: options[0].start, items: eligible, revision: 0, confirmed: true, requestId: randomUUID() };
    const write = (change: object) => POST(request(token, { ...input, ...change }));
    const concurrent = await Promise.all([write({}), write({})]);
    expect(concurrent.map(r => r.status)).toEqual([200, 200]);
    expect((await write({ requestId: randomUUID() })).status).toBe(409);
    expect((await write({ items: [] })).status).toBe(409);
    expect((await currentLineup()).map(p => p.id)).toEqual(eligible.map((p: any) => p.id));
    const [removed, kept] = eligible;
    expect((await write({ revision: 1, requestId: randomUUID(), items: [kept] })).status).toBe(200);
    expect(await weeklyDetail(removed.slug)).toBeNull();
    expect((await weeklyDetail(kept.slug))?.id).toBe(kept.id);
    expect(await weeklyLinesAllowed([removed])).toBe(false);
    expect(await weeklyLinesAllowed([kept])).toBe(true);
    const result = await reserveCheckoutInventory(db, client, { orderId: randomUUID(),
      items: [{ id: removed.id, quantity: 1 }], admitMenu: session => weeklyLinesAllowed([removed], db, session) });
    expect(result).toEqual({ valid: false, code: 'WEEKLY_MENU_CHANGED' });
    expect(await db.collection('inventory').findOne({ productId: removed.id })).toMatchObject({ currentStock: 1 });
    expect(await db.collection('checkout_stock_claims').countDocuments()).toBe(0);
    expect((await write({ revision: 2, requestId: randomUUID(), items: [kept, removed] })).status).toBe(200);
    expect((await currentLineup()).map(p => p.id)).toEqual([kept.id, removed.id]);
    expect(await db.collection('weekly_lineup_audit').countDocuments()).toBe(3);
    expect((await (await GET(request(token))).json()).history.map((e: any) => e.revision)).toEqual([3, 2, 1]);
  }, 20000);
  it('commissions a physical balance once, rejects cross-provider writes and prevents duplicate or negative deductions', async () => {
    const productId = '5'.repeat(24);
    await db.collection('unified_products').insertOne({ id: productId, name: 'Count fixture' });
    const stock = db.collection('inventory');
    await stock.insertOne({ productId, currentStock: 99, stockVerified: false, isActive: true });
    const revision = async () => {
      const response = await balances(new NextRequest('http://localhost/api/admin/inventory', { headers: request(token).headers }));
      expect(response.status).toBe(200);
      return (await response.json()).products.find((item: any) => item.id === productId).balanceRevision;
    };
    const send = async (method: 'PATCH' | 'PUT', rev: string, key: string, amount: number, provider = 'mongodb') => {
      const headers = new Headers(request(token).headers);
      headers.set('Idempotency-Key', key);
      headers.set('X-Inventory-Revision', rev);
      headers.set('X-Inventory-Provider', provider);
      const data = method === 'PUT' ? { currentStock: amount } : { adjustment: amount };
      const req = new NextRequest('http://localhost/api/admin/inventory/' + productId, {
        headers, method, body: JSON.stringify({ ...data, reason: 'Disposable shelf count' }),
      });
      return (method === 'PUT' ? countStock : adjustStock)(req, { params: Promise.resolve({ productId }) });
    };
    const initial = await revision(), key = randomUUID();
    expect((await send('PUT', initial, key, 1, 'turso')).status).toBe(409);
    expect((await send('PUT', initial, key, 1)).status).toBe(200);
    expect(await (await send('PUT', initial, key, 1)).json()).toMatchObject({ replayed: true, currentStock: 1 });
    expect((await send('PUT', initial, key, 10)).status).toBe(409);
    const current = await revision();
    expect((await send('PUT', current, randomUUID(), 20)).status).toBe(409);
    const pending = await db.collection('checkout_stock_claims').insertOne({ orderId: randomUUID(), status: 'reserved', items: [{ productId, quantity: 1 }] });
    expect((await send('PATCH', current, randomUUID(), -1)).status).toBe(409);
    await db.collection('checkout_stock_claims').deleteOne({ _id: pending.insertedId });
    const keys = [randomUUID(), randomUUID()];
    const race = await Promise.all(keys.map(k => send('PATCH', current, k, -1)));
    expect(race.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await (await send('PATCH', current, keys[race.findIndex(r => r.ok)], -1)).json()).toMatchObject({ replayed: true, newStock: 0 });
    const latest = await revision();
    expect((await send('PATCH', latest, randomUUID(), -1)).status).toBe(409);
    await stock.insertOne({ productId, currentStock: 2, stockVerified: true });
    expect((await send('PATCH', latest, randomUUID(), 5)).status).toBe(409);
    expect((await stock.findOne({ productId, currentStock: 0 }))?.stockHistory).toHaveLength(2);
    expect((await db.collection('unified_products').findOne({ id: productId }))?.stock).toBe(0);
    expect(await db.collection('inventory_events').countDocuments({ productId })).toBe(2);
  }, 30000);
});
