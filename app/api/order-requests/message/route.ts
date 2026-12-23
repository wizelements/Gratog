import { NextRequest, NextResponse } from 'next/server';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { ensureRequests, appendCustomerMessage } from '@/lib/commerce/turso-requests.mjs';
import { rateLimitByIp } from '@/lib/rate-limit';
import { alertRequestOwner } from '@/lib/commerce/request-notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const HEADERS = { 'Cache-Control': 'no-store' };
const fail = (code: string, error: string, status = 422) =>
  NextResponse.json({ success: false, code, error }, { status, headers: HEADERS });

/**
 * Customer-initiated website messages on an already persisted NON-market order
 * request. This is NOT Square SMS and does not imply a Square conversation
 * exists. It gives the customer a reliable, durable way to ask questions when
 * the native Square Online-only Text Us widget cannot run on Vercel.
 */
export async function POST(request: NextRequest) {
  const throttle = await rateLimitByIp(request, 8, 'receipt');
  if (!throttle.ok) {
    const response = fail('RATE_LIMITED', 'Please wait a minute before checking or sending another note.', 429);
    response.headers.set('Retry-After', '60');
    return response;
  }

  let body: any;
  try { body = await request.json(); } catch { return fail('INVALID_JSON', 'Invalid message.', 400); }
  const requestId = typeof body?.requestId === 'string' ? body.requestId : '';
  const messageId = typeof body?.messageId === 'string' ? body.messageId : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if(body?.action==='review'){
    if(!/^nonmarket_order_request_[0-9a-f]{64}$/.test(requestId)||!email||email.length>254)
      return fail('REQUEST_NOT_FOUND','Unable to match this receipt.',404);
    try{
      const db=requestDatabase();
      const result=await db.execute({sql:`SELECT payload FROM tog_order_requests WHERE id=?
        AND json_extract(payload,'$.customer.email')=? AND json_extract(payload,'$.paymentStatus')='not_charged'`, args:[requestId,email]});
      if(!result.rows.length)return fail('REQUEST_NOT_FOUND','Unable to match this receipt.',404);
      const row=JSON.parse(String(result.rows[0].payload));
      return NextResponse.json({success:true,status:row.status,quote:row.status==='quoted'?row.finalQuote:null,
        updatedAt:[row.lastMerchantActionAt,row.lastCustomerMessageAt].filter(Boolean).sort().pop()||null},{headers:HEADERS});
    }catch{return fail('REVIEW_UNAVAILABLE','Please try again later.',503);}
  }
  if (!/^nonmarket_order_request_[0-9a-f]{64}$/.test(requestId) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(messageId) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
      message.length < 5 || message.length > 2000) {
    return fail('MESSAGE_DETAILS_REQUIRED', 'Provide a valid request, email, and message of 5–2,000 characters.');
  }

  try {
    const db = requestDatabase();
    await ensureRequests(db);
    const result = await appendCustomerMessage(db, {requestId, email, messageId, message});
    if (result === 'missing') return fail('REQUEST_NOT_FOUND', 'The request and email could not be matched.', 404);
    if (result === 'closed') return fail('REQUEST_CLOSED','This request was declined. Start a new request to ask again.',409);
    if (result === 'limit') return fail('MESSAGE_LIMIT_REACHED','Use our contact page for additional messages.',409);
    if (result === 'conflict') return fail('MESSAGE_CONFLICT','Your note has changed. Please start a new message.',409);
    if (result === 'duplicate') return NextResponse.json({ success:true, status:'saved', messageId,
      delivery:'merchant_inbox', squareSmsSent:false, duplicate:true }, {headers:HEADERS});
    await alertRequestOwner(requestId, messageId).catch(() => undefined);

    return NextResponse.json({ success: true, status: 'saved', messageId,
      delivery: 'merchant_inbox', squareSmsSent: false,
      message: 'Your website message was saved for the Taste of Gratitude team. No SMS or payment was sent.' },
      { status: 201, headers: HEADERS });
  } catch {
    return fail('MESSAGE_SERVICE_UNAVAILABLE',
      'Your message could not be saved. Please use the business contact page.', 503);
  }
}
