import { it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { createHmac, randomUUID } from 'node:crypto';
import { disposableStore } from '../setup/turso';
import { POST } from '@/app/api/webhooks/square/route';

let store: ReturnType<typeof disposableStore>;
vi.mock('@/lib/db-optimized', () => ({ connectToDatabase: async () => store }));
vi.mock('@/lib/staff-notifications', () => ({ claimAndNotifyStaffOrder: vi.fn() }));
vi.mock('@/lib/resend-email', () => ({ sendOrderConfirmationEmail: vi.fn() }));
vi.mock('@/lib/square/syncSingleItem', () => ({ syncSingleCatalogItem: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@sentry/nextjs', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));

afterEach(() => { store.close(); vi.unstubAllEnvs(); });
const url = 'https://example.invalid/api/webhooks/square';
const key = randomUUID();
function post(event_id: string, type: string, object: object, valid = true) {
  const body = JSON.stringify({ event_id, type, data: { object } });
  const signature = createHmac('sha256', valid ? key : randomUUID()).update(url + body).digest('base64');
  return POST(new NextRequest(url, { method: 'POST', body, headers: { 'x-square-hmacsha256-signature': signature } }));
}

it('verifies signatures, rolls back a broken batch and reconciles only the configured location', async () => {
  store = disposableStore();
  vi.stubEnv('SQUARE_WEBHOOK_SIGNATURE_KEY', key);
  vi.stubEnv('SQUARE_LOCATION_ID', 'shop');
  const catalog = store.db.collection('square_catalog_items');
  await catalog.insertOne({ id: 'item', name: 'Fixture', variations: [{ id: 'v' }] });
  const count = { catalog_object_id: 'v', location_id: 'shop', state: 'IN_STOCK', quantity: '3', calculated_at: new Date().toISOString() };
  const type = 'inventory.count.updated';
  const batch = { inventory_counts: [count, { ...count, location_id: 'elsewhere', quantity: '50' }] };
  expect((await post('a', type, batch, false)).status).toBe(401);
  expect((await post('', type, batch)).status).toBe(400);
  expect((await post('a', type, { inventory_counts: [count, { ...count, quantity: '3x' }] })).status).toBe(500);
  expect(await store.db.collection('square_inventory').findOne({})).toBeNull();
  expect((await post('a', type, batch)).status).toBe(200);
  expect(await (await post('a', type, batch)).json()).toMatchObject({ cached: true });
  expect((await post('b', type, { ...count, calculated_at: '2020-01-01T00:00:00Z', quantity: '99' })).status).toBe(200);
  expect(await catalog.findOne({ id: 'item' })).toMatchObject({ inventoryCount: 3, variations: [{ inventoryCount: 3 }] });
  expect(await store.db.collection('inventory').findOne({})).toMatchObject({ currentStock: 3, isActive: false });
});

it('keeps authorizations and declines unpaid and deduplicates a completed refund', async () => {
  store = disposableStore();
  vi.stubEnv('SQUARE_WEBHOOK_SIGNATURE_KEY', key);
  const orders = store.db.collection('orders');
  for (const status of ['APPROVED', 'FAILED']) {
    await orders.insertOne({ id: status, squareOrderId: status, status: 'pending' });
    expect((await post(status, 'payment.updated', { payment: { id: status, order_id: status, status } })).status).toBe(200);
    const order = await orders.findOne({ id: status });
    expect(order.paidAt).toBeUndefined();
    expect(order.status).toBe(status === 'FAILED' ? 'payment_failed' : 'payment_processing');
  }
  await orders.insertOne({ id: 'order', squarePaymentId: 'payment', status: 'CONFIRMED', total: 10 });
  const refund = { id: 'r', payment_id: 'payment', status: 'COMPLETED', amount_money: { amount: 1000, currency: 'USD' } };
  const send = () => post('refund', 'refund.updated', { refund });
  expect((await send()).status).toBe(200);
  expect(await (await send()).json()).toMatchObject({ cached: true });
  expect(await orders.findOne({ id: 'order' })).toMatchObject({ status: 'refunded', refundAmount: 1000 });
});
