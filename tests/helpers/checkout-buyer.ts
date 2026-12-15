import { POST } from '@/app/api/orders/create/route';
import { marketCalendar } from '@/adapters/fulfillmentAdapter';

const parent = 'TESTPARENT00000000000001';
const variation = 'TESTVARIATION00000000001';
export const product = { id: parent, squareId: parent, name: 'Test drink', inStock: true, available: true,
  stock: 10, priceCents: 1200, variations: [{ id: variation, priceCents: 1200, name: '16 oz' }] };
export const pickup = () => ({ locationId: 'serenbe', date: marketCalendar('serenbe')[1].toISOString() });
export const payload = () => ({
  cart: [{ productId: parent, variationId: variation, catalogObjectId: variation, quantity: 1, price: 0.01 }],
  customer: { name: 'Test Customer', email: 'buyer@example.invalid' },
  fulfillmentType: 'pickup_market', pickup: pickup(), total: 0.01,
});
export async function submit(body: unknown, key: string) {
  const response = await POST(new Request('https://example.invalid/api/orders/create', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  }));
  return { status: response.status, ...await response.json() };
}
