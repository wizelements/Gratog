import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@libsql/client';
import { saveRequest, ensureRequests, listRequests, appendCustomerMessage } from '@/lib/commerce/turso-requests.mjs';
import { NextRequest } from 'next/server';
import { verifiedSquareSmsNumber, verifiedSquareSmsHref } from '@/lib/square-messages-contact';
import { readFileSync } from 'node:fs';

const fakes = vi.hoisted(() => ({
  db: null as any,
  rateLimit: vi.fn(), notify: vi.fn(), access: vi.fn(),
}));
vi.mock('@/lib/commerce/request-database.mjs', () => ({ requestDatabase: () => { fakes.access(); return fakes.db; } }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitByIp: fakes.rateLimit,
}));
vi.mock('@/lib/commerce/request-notifications', () => ({
  alertRequestOwner: fakes.notify,
}));
import { POST } from '../app/api/order-requests/message/route';

const orderId = 'nonmarket_order_request_' + 'a'.repeat(64);
const email = 'buyer@example.test';
const messageId = 'd98b8d0f-b3f0-4506-b84c-a02a5e2a33a5';
const valid = { requestId: orderId, messageId, email, message: 'Please confirm the delivery window.' };
const req = (body: unknown) => new NextRequest('http://localhost/api/order-requests/message', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

describe('Custom-site customer message handoff: durable, no fake SMS', () => {
  afterEach(() => { fakes.db.close(); });
  beforeEach(async () => {
    vi.clearAllMocks();
    fakes.rateLimit.mockResolvedValue({ ok: true });
    fakes.db = createClient({url:':memory:'});
    await ensureRequests(fakes.db);
    await saveRequest(fakes.db,{_id:orderId,customer:{email,name:'Test Customer'},requestHash:'test',
      createdAt:new Date(),paymentStatus:'not_charged',capacityReserved:false,status:'awaiting_merchant_review'});
    fakes.notify.mockResolvedValue({ queued: true });
  });

  it('persists one message on the matched request and confirms website delivery only', async () => {
    const response = await POST(req(valid));
    const data = await response.json();
    expect(response.status).toBe(201);
    expect(data).toMatchObject({
      success: true, delivery: 'merchant_inbox', squareSmsSent: false, messageId,
    });
    const rows = await listRequests(fakes.db, null);
    expect(rows).toHaveLength(1);
    expect(rows[0]._id).toBe(orderId);
    expect(rows[0].customer.email).toBe(email);
    expect(rows[0].customerMessages).toHaveLength(1);
    expect(rows[0].customerMessages[0]).toMatchObject({ messageId, message: valid.message,
      source:'website_form',squareSmsSent:false });
    expect(fakes.notify).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(data)).not.toContain('paid');
  });

  it('rejects forged references, empty messages and bad email before database access', async () => {
    for (const invalid of [
      { ...valid, requestId: 'customer_1' },
      { ...valid, email: 'not-an-email' },
      { ...valid, message: 'No' },
      { ...valid, messageId: 'bad' },
    ]) {
      const response = await POST(req(invalid));
      expect(response.status).toBe(422);
    }
    expect(fakes.access).not.toHaveBeenCalled();
  });

  it('does not expose the order or append a message when email does not match', async () => {
    const response = await POST(req({...valid,email:'wrong@example.invalid'}));
    expect(response.status).toBe(404);
    expect((await listRequests(fakes.db,null))[0].customerMessages).toHaveLength(0);
    expect(fakes.notify).not.toHaveBeenCalled();
  });

  it('handles concurrent retries once and rejects a changed message using the same key',async()=>{
    const attempts=await Promise.all(Array.from({length:10},()=>POST(req(valid))));
    expect(attempts.filter(r=>r.status===201)).toHaveLength(1);
    expect(attempts.filter(r=>r.status===200)).toHaveLength(9);
    expect((await (await POST(req(valid))).json()).duplicate).toBe(true);
    expect((await POST(req({...valid,message:'Changed message.'}))).status).toBe(409);
    expect(fakes.notify).toHaveBeenCalledTimes(1);
    expect((await listRequests(fakes.db,null))[0].customerMessages).toHaveLength(1);
  });

  it('rejects unbounded message history and rate-limited clients',async()=>{
    for(let n=0;n<12;n++)await appendCustomerMessage(fakes.db,{...valid,messageId:'test-'+n});
    expect((await POST(req(valid))).status).toBe(409);
    fakes.rateLimit.mockResolvedValueOnce({ok:false});
    expect((await POST(req(valid))).status).toBe(429);
  });

  it('keeps the customer message even if an owner alert fails',async()=>{
    fakes.notify.mockRejectedValueOnce(new Error('provider unavailable'));
    expect((await POST(req(valid))).status).toBe(201);
    expect((await listRequests(fakes.db,null))[0].customerMessages).toHaveLength(1);
  });

  it('never exposes a Text Us action without verified Square toll-free identity', () => {
    const number = '+1 (800) 234-5678';
    expect(verifiedSquareSmsNumber(number, undefined)).toBeNull();
    expect(verifiedSquareSmsHref(number, 'false')).toBeNull();
    expect(verifiedSquareSmsHref('+1 404 234 5678', 'true')).toBeNull();
    expect(verifiedSquareSmsHref('sms:+18002345678', 'true')).toBeNull();
    expect(verifiedSquareSmsHref(number, 'true', 'abcdef123456'))
      .toBe('sms:+18002345678?body=Taste%20of%20Gratitude%20order%20request%20abcdef123456');
    expect(verifiedSquareSmsHref(number, 'true', '../../inject'))
      .toBe('sms:+18002345678');
  });

  it('website button and merchant inbox never claim a Square SMS was sent', () => {
    const button = readFileSync('components/WebsiteMessageButton.tsx', 'utf8');
    const receipt = readFileSync('components/checkout/OrderRequestMessage.tsx', 'utf8');
    const admin = readFileSync('app/admin/nonmarket-orders/page.tsx', 'utf8');
    expect(button).toContain('"/contact?source=message-us#send-message"');
    expect(button).toContain('Message us');
    expect(receipt).toContain("fetch('/api/order-requests/message'");
    expect(receipt).toContain('not to your phone’s text messages');
    expect(admin).toContain('customerMessages.map');
    expect(admin).toContain('Reply by email');
  });
});
