import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/payments/route';
import { payload, product, submit } from './checkout-buyer';

const variation = product.variations[0].id;
export const locationId = 'LOCAL_SANDBOX_FIXTURE';
const amount = { amount: 1200, currency: 'USD' };

// Provider test doubles only. These responses cannot certify Square.
export function getTestCatalogObject(id: string) {
  const details = id === product.id
    ? { type: 'ITEM', item_data: { name: product.name, variations: [{ id: variation }] } }
    : { type: 'ITEM_VARIATION', item_variation_data: {
        item_id: product.id, pricing_type: 'FIXED_PRICING', price_money: amount,
      } };
  return { success: true, data: { object: { id, present_at_all_locations: true, ...details } } };
}

export function getTestOrder(id: string) {
  return { success: true, data: { order: {
    id, reference_id: id.slice(3), location_id: locationId, total_money: amount,
    line_items: [{ catalog_object_id: variation, quantity: '1', base_price_money: amount }],
  } } };
}

export async function createTestBuyer() {
  const body = payload();
  body.customer.email = randomUUID() + '@example.invalid';
  const result = await submit(body, randomUUID());
  if (!result.order?.orderAccessToken) throw Error('Buyer admission failed: ' + result.code);
  return result.order;
}

export async function pay(order: { id: string; orderAccessToken: string }) {
  const response = await POST(new NextRequest('https://example.invalid/api/payments', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: order.id, orderAccessToken: order.orderAccessToken,
      sourceId: 'synthetic-token', amountCents: amount.amount, currency: 'USD' }),
  }));
  return { status: response.status, ...await response.json() };
}
