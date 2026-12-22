import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { ensureRequests, saveRequest, setReceiptStatus } from '@/lib/commerce/turso-requests.mjs';
import { acknowledgeRequest, alertRequestOwner } from '@/lib/commerce/request-notifications';
import { marketInquiryOnly } from '@/lib/commerce/request-options';
import { rateLimitByIp } from '@/lib/rate-limit';
import { verifiedSquareSmsHref } from '@/lib/square-messages-contact';
import {
  OrderRequestValidationError,
  validatedRequest,
  verifiedSquareTextUsPage,
} from '@/lib/commerce/nonmarket-order-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
const fail = (code: string, error: string, status = 422) =>
  NextResponse.json({success:false, code, error}, {status, headers});

export async function POST(request: NextRequest) {
  const throttle = await rateLimitByIp(request, 18);
  if (!throttle.ok) return fail('RATE_LIMITED', 'Too many requests. Please wait and try again.', 429);

  let body: unknown;
  try { body = await request.json(); } catch { return fail('INVALID_JSON', 'Invalid request.', 400); }
  let draft: ReturnType<typeof validatedRequest>;
  try {
    draft = validatedRequest(body);
    if (draft.items.some(line=>marketInquiryOnly(line.slug))) {
      return fail('MARKET_FLOW_REQUIRED','Please use market options to ask about these flavors.');
    }
    if ((body as {items:Array<Record<string,unknown>>}).items.some(line => !Number.isSafeInteger(line.expectedUnitPriceCents))) {
      return fail('PRICE_REVIEW_REQUIRED', 'Refresh the request form and review the current estimate.');
    }
  } catch (error) {
    if (error instanceof OrderRequestValidationError) return fail(error.code, error.message);
    return fail('ORDER_REQUEST_INVALID', 'Review your items and fulfillment details.');
  }

  const id = 'nonmarket_order_request_' + createHash('sha256')
    .update(draft.requestId + ':' + draft.customer.email).digest('hex');
  const immutable = JSON.stringify(draft);
  const immutableHash = createHash('sha256').update(immutable).digest('hex');
  const record = {
    ...draft,
    _id: id,
    requestHash: immutableHash,
    source: 'website_nonmarket_square_messages',
    squarePaymentId: null,
    squareOrderId: null,
    paymentLink: null,
    customerConversationStatus: 'not_started',
    createdAt: new Date(),
  };
  try {
    const db = requestDatabase();
    await ensureRequests(db);
    const saved = await saveRequest(db, record);
    if (saved.conflict) return fail('IDEMPOTENCY_CONFLICT', 'The request has changed. Start a new order request.', 409);
    if (!saved.inserted) {
      return NextResponse.json({
        success:true, requestId:id, status:saved.status, paymentStatus:'not_charged',
        merchandiseTotalCents:draft.merchandiseTotalCents, items:draft.items,
        squareTextUsPage:verifiedSquareTextUsPage(process.env.SQUARE_TEXT_US_HOSTED_URL),
        squareSmsHref:verifiedSquareSmsHref(process.env.SQUARE_MESSAGES_DEDICATED_NUMBER,
          process.env.SQUARE_MESSAGES_NUMBER_VERIFIED, id.slice(-12)),
        message:'This order request was already received. No charge was made.',
      }, {headers});
    }

    const [messageId] = await Promise.all([
      acknowledgeRequest(id, draft).catch(() => null),
      alertRequestOwner(id).catch(() => undefined),
    ]);
    const emailStatus = messageId ? 'sent_to_provider' : 'unavailable';
    await setReceiptStatus(db, id, {status:emailStatus, provider:messageId ? 'resend' : null, messageId}).catch(() => undefined);

    return NextResponse.json({
      success:true,
      requestId:id,
      merchandiseTotalCents:draft.merchandiseTotalCents,
      items:draft.items,
      status:draft.status,
      paymentStatus:'not_charged',
      emailStatus,
      squareTextUsPage:verifiedSquareTextUsPage(process.env.SQUARE_TEXT_US_HOSTED_URL),
        squareSmsHref:verifiedSquareSmsHref(process.env.SQUARE_MESSAGES_DEDICATED_NUMBER,
          process.env.SQUARE_MESSAGES_NUMBER_VERIFIED, id.slice(-12)),
      message:'Your request is saved, not paid or reserved. Taste of Gratitude will confirm stock, scheduling and final charges before providing a Square payment link.',
    }, {status:201,headers});
  } catch {
    return fail('REQUEST_UNAVAILABLE', 'Order request service is temporarily unavailable. No payment was made.',503);
  }
}
