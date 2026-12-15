export const dynamic = 'force-dynamic';

import { findApprovedOrderPriceMismatch } from '@/lib/merchant-pricing';
import { logger } from '@/lib/logger';
import {tursoPreviewSelected,TursoPreviewRefusal} from '@/lib/checkout/turso-preview-runtime.mjs';
import { RequestContext } from '@/lib/request-context';
import { NextRequest, NextResponse } from 'next/server';
import { createPayment, getPayment as getSquarePayment, findOrCreateCustomer, createOrder as createSquareOrder, getOrder as getSquareOrder, getCatalogObject, getSquareConfig } from '@/lib/square-api';
import type { OrderFulfillment, OrderLineItem } from '@/lib/square-api';
import { canonicalVariationId, certifyCanonicalSquareVariation, verifyCanonicalSquareOrder, validateVariationStockForCheckout } from '@/lib/square/canonical-variation';
import { readSquareLiveInventory } from '@/lib/square-live-inventory';
import type { SquareCheckoutLine } from '@/lib/square/canonical-variation';
import { connectToDatabase } from '@/lib/db-optimized';
import { randomUUID } from 'crypto';
import * as Sentry from '@sentry/nextjs';
import { 
  persistWithFallback, 
  criticalAlert,
  withRetry 
} from '@/lib/critical-operations';
import { rewardsSystem } from '@/lib/enhanced-rewards';
import { sendOrderConfirmationEmail } from '@/lib/resend-email';
import { claimAndNotifyStaffOrder } from '@/lib/staff-notifications';
import { consumeInventoryForPaidOrder, checkInventoryForPayment } from '@/lib/custom-inventory';
import { reserveCheckoutInventory, releaseCheckoutInventory } from '@/lib/checkout/stock-reservation';
import { verifyRequestAuthentication } from '@/lib/rewards-security';
import { verifyOrderMapping } from '@/lib/square/order-mapping';
import { weeklyLinesAllowed } from '@/lib/menus/weekly-policy';
import { validateCheckoutFulfillment, validateMarketOnlyFulfillment } from '@/lib/order-admission';
import { validateGeorgiaDestination } from '@/lib/georgia-orders';
import {
  generateOrderAccessToken,
  verifyOrderAccessToken,
} from '@/lib/order-access-token';

/**
 * Square Payments API - Web Payments SDK Integration
 * 
 * SECURITY HARDENED VERSION - Fixes applied:
 * 1. Stable idempotency key per order (prevents double-charge on retry)
 * 2. Pre-payment check for existing successful payment
 * 3. Fail fast when order not found (no orphan payments)
 * 4. Atomic status transition before calling Square (prevents race conditions)
 * 5. Amount mismatch blocking for significant differences
 * 6. Email deduplication with emailSentAt flag
 * 7. Coupon failure logged as error
 */

// Status precedence for safe transitions (higher = more final)
const STATUS_PRECEDENCE: Record<string, number> = {
  'PENDING_PAYMENT': 1,
  'PREORDER_PENDING_PAYMENT': 1,
  'SHIPPING_PENDING_PAYMENT': 1,
  'pending': 1,
  'payment_processing': 2,
  'processing': 2,
  'PENDING_CONFIRMATION': 2,
  'CONFIRMED': 3,
  'PREORDER_CONFIRMED': 3,
  'SHIPPING_CONFIRMED': 3,
  'paid': 3,
  'COMPLETED': 3,
  'completed': 3,
  'payment_completed': 3,
  'PREPARING': 4,
  'READY': 5,
  'PICKED_UP': 6,
  'shipped': 7,
  'delivered': 8,
  'REFUNDED': 9,
  'PARTIALLY_REFUNDED': 9,
  'refunded': 9,
  'CANCELLED': 10,
  'cancelled': 10
};

// Paid statuses that should block new payment attempts - FIXED: Use standardized values
const PAID_STATUSES = ['CONFIRMED', 'PREORDER_CONFIRMED', 'SHIPPING_CONFIRMED', 'PAID', 'paid', 'COMPLETED', 'completed', 'payment_completed'];

// Final statuses that should block any payment attempt (paid, refunded, cancelled)
const FINAL_STATUSES = [...PAID_STATUSES, 'REFUNDED', 'PARTIALLY_REFUNDED', 'refunded', 'CANCELLED', 'cancelled'];

// Pre-payment states that are valid for starting a new payment - FIXED: Use standardized values
const PRE_PAYMENT_STATES = ['pending', 'PENDING', 'PENDING_PAYMENT', 'PREORDER_PENDING_PAYMENT', 'SHIPPING_PENDING_PAYMENT', 'payment_failed'];

const ORDER_ACCESS_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes

function isInternalPrincipal(auth: any): boolean {
  if (!auth?.authenticated) {
    return false;
  }

  return (
    auth.authType === 'master_key' ||
    auth.authType === 'admin_key' ||
    auth.userId === 'system' ||
    auth.userId === 'admin'
  );
}

function canAccessOrder(auth: any, order: any): boolean {
  if (!auth?.authenticated || !order) {
    return false;
  }

  if (isInternalPrincipal(auth)) {
    return true;
  }

  const orderEmail = String(order.customer?.email || order.customerEmail || '').trim().toLowerCase();
  const userEmail = String(auth.userEmail || '').trim().toLowerCase();
  return orderEmail.length > 0 && orderEmail === userEmail;
}

function buildSquareFulfillments(
  order: any,
  customerDisplayName: string,
  customerPhone?: string
): OrderFulfillment[] {
  const fulfillmentType = String(order?.fulfillment?.type || order?.fulfillmentType || '').toLowerCase();
  const recipient = {
    displayName: customerDisplayName || 'Taste of Gratitude Customer',
    phoneNumber: customerPhone || undefined,
  };

  if (fulfillmentType.includes('shipping')) {
    const address = order.shippingAddress || order.fulfillment?.address;
    if (!address?.street || !address?.city || !address?.state || !address?.zip) {
      return [];
    }

    return [
      {
        type: 'SHIPMENT',
        state: 'PROPOSED',
        shipmentDetails: {
          recipient: {
            ...recipient,
            address: {
              addressLine1: [address.street, address.suite].filter(Boolean).join(', '),
              locality: address.city,
              administrativeDistrictLevel1: address.state,
              postalCode: address.zip,
              country: 'US',
            },
          },
          shippingNote: [order.shippingService, order.deliveryQuoteMessage || order.fulfillment?.message]
            .filter(Boolean)
            .join(' — ') || undefined,
        },
      },
    ];
  }

  if (fulfillmentType.includes('pickup')) {
    const pickup = order.pickup || order.fulfillment?.pickup || {};
    const pickupAt = typeof pickup.date === 'string' && pickup.date.includes('T')
      ? pickup.date
      : undefined;

    return [
      {
        type: 'PICKUP',
        state: 'PROPOSED',
        pickupDetails: {
          recipient,
          scheduleType: pickupAt ? 'SCHEDULED' : 'ASAP',
          pickupAt,
          note: [pickup.locationId, pickup.instructions].filter(Boolean).join(' — ') || undefined,
        },
      },
    ];
  }

  return [];
}

export async function POST(request: NextRequest) {
  const ctx = new RequestContext();
  const json = (payload: Record<string, unknown>, status = 200) =>
    NextResponse.json({ ...payload, traceId: ctx.traceId }, { status });

  try {
    const body = await request.json();
    if (tursoPreviewSelected()) {
      try {
        const {payTursoPreviewBuyerOrder}=await import('@/lib/checkout/turso-preview-buyer.mjs');
        return json(await payTursoPreviewBuyerOrder(body));
      } catch(error) {
        const code=error instanceof TursoPreviewRefusal ? error.code :
          'PAYMENT_RECONCILIATION_REQUIRED';
        const status=error instanceof TursoPreviewRefusal ? error.status : 503;
        // Never invite another charge when the provider outcome is ambiguous.
        return json({success:false,code,
          error:'Payment could not be confirmed. Please do not pay again until your order is checked.'},status);
      }
    }
    const { 
      sourceId,
      amountCents,
      currency = 'USD',
      orderId,
      squareOrderId: existingSquareOrderId,
      orderAccessToken: orderAccessTokenFromBody,
      token: orderAccessTokenAlias,
      customer,
      lineItems = [],
      idempotencyKey: clientIdempotencyKey,
      metadata = {}
    } = body;
    const orderAccessTokenInput = String(
      orderAccessTokenFromBody || orderAccessTokenAlias || ''
    ).trim();
    const auth = (await verifyRequestAuthentication(request, { allowPublic: true })) as any;
    
    // ========================================================================
    // VALIDATION: Required fields
    // ========================================================================
    if (!sourceId) {
      return json({ success: false, error: 'Payment source ID (token) is required' }, 400);
    }
    
    if (currency !== 'USD') {
      return json({ success: false, code: 'INVALID_CURRENCY', error: 'Checkout requires USD.' }, 400);
    }
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      return json({ success: false, error: 'Valid amount is required' }, 400);
    }

    if (!orderId) {
      return json({ success: false, error: 'Order ID is required for payment processing' }, 400);
    }

    // Normal weekly market reservations are intentionally allowed at item-level quantities.
    // Bulk preorder minimums are enforced only by the dedicated /preorder workflow.

    if (!orderAccessTokenInput && !auth?.authenticated) {
      return json(
        {
          success: false,
          error: 'Unauthorized',
          code: 'UNAUTHORIZED_PAYMENT_ACCESS',
        },
        401
      );
    }
    
    logger.debug('API', 'Payment request received', {
      traceId: ctx.traceId,
      orderId,
      amountCents
    });
    
    // ========================================================================
    // DATABASE CONNECTION (fail fast if unavailable)
    // FIX P0-3: Clear any stuck payment_processing status on DB failure
    // ========================================================================
    let db;
    let client;
    try {
      const dbConnection = await connectToDatabase();
      db = dbConnection.db;
      client = dbConnection.client;
    } catch (dbConnError) {
      logger.error('API', 'Database connection failed - cannot process payment safely', {
        traceId: ctx.traceId,
        error: dbConnError instanceof Error ? dbConnError.message : String(dbConnError)
      });
      
      Sentry.captureException(dbConnError, {
        tags: { api: 'payments', stage: 'db_connect' }
      });
      
      // A database connection failure does not prove the processor did not
      // charge an order. Never clear somebody else's processing lock during
      // an outage; this could admit a second payment attempt.

      return json(
        { 
          success: false, 
          error: 'Payment system temporarily unavailable. Please try again in a moment.',
          code: 'DB_UNAVAILABLE'
        },
        500
      );
    }
    
    // ========================================================================
    // FIX #3: FETCH ORDER (fail fast if not found)
    // No more orphan payments - order MUST exist
    // ========================================================================
    let order = await db.collection('orders').findOne({ id: orderId }) 
                || await db.collection('orders').findOne({ _id: orderId });
    
    if (!order) {
      logger.error('API', 'Order not found - blocking payment to prevent orphan charge', { 
        traceId: ctx.traceId,
        orderId 
      });
      
      Sentry.captureMessage('Payment attempted for non-existent order', {
        level: 'warning',
        tags: { api: 'payments', issue: 'order_not_found' },
        extra: { orderId, traceId: ctx.traceId }
      });
      
      return json(
        { 
          success: false, 
          error: 'Order not found. Please refresh and try again, or contact support if the issue persists.',
          code: 'ORDER_NOT_FOUND'
        },
        404
      );
    }

    const resolvedOrderId = String(order.id || orderId);
    const tokenClaims = verifyOrderAccessToken(orderAccessTokenInput, {
      expectedOrderId: resolvedOrderId,
      expectedEmail: order.customer?.email || order.customerEmail || null,
    });

    if (!tokenClaims && !canAccessOrder(auth, order)) {
      logger.warn('API', 'Unauthorized payment attempt blocked', {
        traceId: ctx.traceId,
        orderId: resolvedOrderId,
        authType: auth?.authType || 'public',
        hasToken: Boolean(orderAccessTokenInput),
      });
      
      // FIX P2-3: Check if token expired vs completely invalid
      let errorMessage = 'Unauthorized';
      let errorCode = 'UNAUTHORIZED_PAYMENT_ACCESS';
      let shouldRestart = false;
      
      if (orderAccessTokenInput) {
        // Token was provided but invalid - likely expired
        errorMessage = 'Your session has expired. Please restart checkout to continue.';
        errorCode = 'ORDER_ACCESS_TOKEN_EXPIRED';
        shouldRestart = true;
      }
      
      return json(
        {
          success: false,
          error: errorMessage,
          code: errorCode,
          shouldRestart,
          orderId: resolvedOrderId,
        },
        401
      );
    }

    // ========================================================================
    // FIX #2: CHECK FOR EXISTING SUCCESSFUL PAYMENT
    // Prevents double-charges if previous attempt succeeded but response failed
    // ========================================================================
    try {
      let existingPayment = await db.collection('payment_records').findOne({
        'metadata.orderId': resolvedOrderId,
        status: { $in: ['COMPLETED', 'APPROVED'] }
      });

      // Migration fallback for historical records.
      if (!existingPayment) {
        existingPayment = await db.collection('payments').findOne({
          'metadata.orderId': resolvedOrderId,
          status: { $in: ['COMPLETED', 'APPROVED'] }
        });
        if (existingPayment) {
          logger.warn('API', 'Payment found in legacy "payments" collection — migration incomplete', {
            traceId: ctx.traceId,
            orderId: resolvedOrderId,
            paymentId: existingPayment.squarePaymentId,
          });
        }
      }

      if (existingPayment?.status === 'APPROVED') {
        // An authorization is not a captured payment. Hold further attempts
        // until capture/reconciliation confirms final status.
        return json({
          success: false,
          code: 'PAYMENT_CAPTURE_PENDING',
          error: 'Payment authorization is pending confirmation. Please check order status before retrying.',
        }, 409);
      }

      if (existingPayment && [order.status, order.paymentStatus].some(
        (status) => ['REFUNDED', 'PARTIALLY_REFUNDED', 'CANCELLED', 'CANCELED']
          .includes(String(status || '').toUpperCase())
      )) {
        return json({ success: false, code: 'ORDER_PAYMENT_ALREADY_RECONCILED',
          error: 'This payment has already been refunded or the order is closed. Review your order status; no new charge was made.' }, 409);
      }
      if (existingPayment) {
        logger.info('API', 'Returning existing successful payment (idempotency protection)', {
          traceId: ctx.traceId,
          orderId: resolvedOrderId,
          existingPaymentId: existingPayment.squarePaymentId
        });

        const existingOrderAccessToken = generateOrderAccessToken({
          orderId: resolvedOrderId,
          customerEmail:
            order.customer?.email ||
            order.customerEmail ||
            existingPayment.metadata?.customerEmail ||
            customer?.email,
          ttlMs: ORDER_ACCESS_TOKEN_TTL_MS,
        });

        return json({
          success: true,
          payment: {
            id: existingPayment.squarePaymentId,
            status: existingPayment.status,
            amountCents: existingPayment.amountCents,
            currency: existingPayment.currency || 'USD',
            receiptUrl: existingPayment.receiptUrl,
            cardLast4: existingPayment.cardLast4,
            cardBrand: existingPayment.cardBrand
          },
          orderId: resolvedOrderId,
          orderAccessToken: existingOrderAccessToken,
          orderAccessTokenExpiresAt: existingOrderAccessToken
            ? new Date(Date.now() + ORDER_ACCESS_TOKEN_TTL_MS).toISOString()
            : null,
          message: 'Payment already completed for this order',
          _cached: true
        });
      }
    } catch (paymentLookupError) {
      // Fail closed: the database may already contain a captured payment.
      // Charging when this lookup failed risks a duplicate Square transaction.
      logger.error('API', 'Payment lookup failed - refusing to charge', {
        traceId: ctx.traceId,
        orderId: resolvedOrderId,
        error: paymentLookupError instanceof Error ? paymentLookupError.message : String(paymentLookupError)
      });
      return json({ success: false, code: 'PAYMENT_RECONCILIATION_UNAVAILABLE',
        error: 'We could not verify whether your order was already charged. Please check order status before retrying.' }, 503);
    }
    
    const fulfillmentAdmission = validateCheckoutFulfillment(order);
    if (!fulfillmentAdmission.valid) {
      return json({ success: false, code: fulfillmentAdmission.code, error: fulfillmentAdmission.message }, 422);
    }
    const marketAdmission = validateMarketOnlyFulfillment(order, order.items);
    if (!marketAdmission.valid) {
      return json({ success: false, code: marketAdmission.code, error: marketAdmission.message }, 422);
    }

    // Enforce current service geography even for unpaid orders created before this policy.
    const paymentFulfillmentType = String(order.fulfillment?.type || order.fulfillmentType || '').toLowerCase();
    if (paymentFulfillmentType.includes('shipping') || paymentFulfillmentType.includes('delivery')) {
      const destination = paymentFulfillmentType.includes('shipping')
        ? (order.shippingAddress || order.fulfillment?.address)
        : (order.deliveryAddress || order.fulfillment?.address);
      const eligibility = validateGeorgiaDestination(destination);
      if (!eligibility.valid) {
        return json({ success: false, error: eligibility.message, code: eligibility.code }, 422);
      }
    }

    // ========================================================================
    // DOUBLE-CHARGE PREVENTION: Check if order is in a final state
    // Includes paid, refunded, cancelled
    // ========================================================================
    if (FINAL_STATUSES.includes(order.status) || FINAL_STATUSES.includes(order.paymentStatus)) {
      const isPaid = PAID_STATUSES.includes(order.status) || PAID_STATUSES.includes(order.paymentStatus);
      const errorMessage = isPaid 
        ? 'This order has already been paid.'
        : 'This order has been cancelled or refunded. Please create a new order.';
      
      logger.warn('API', 'Payment blocked: Order in final state', { 
        traceId: ctx.traceId,
        orderId, 
        status: order.status,
        paymentStatus: order.paymentStatus,
        existingPaymentId: order.squarePaymentId
      });
      
      return json(
        { 
          success: false, 
          error: errorMessage,
          alreadyPaid: isPaid,
          orderStatus: order.status,
          orderId,
          existingPaymentId: order.squarePaymentId
        },
        409
      );
    }
    
    // An inventory count below zero (or missing stock ledger) cannot support
    // a charge. This must run BEFORE the payment-processing lock and Square
    // createPayment, not after charging the customer.
    const stockAdmission = await checkInventoryForPayment(db, order.items);
    if (!stockAdmission.valid) {
      return json({
        success: false,
        code: stockAdmission.code,
        error: 'This batch is not confirmed as in stock yet. Please request the next batch before paying.',
      }, 409);
    }

    // ========================================================================
    // SERVER-AUTHORITATIVE IDEMPOTENCY KEY
    // Use stored key if exists, otherwise generate stable key from orderId
    // This ensures ALL attempts for this order use the SAME key
    // ========================================================================
    const serverStableKey = `pay_${orderId.slice(0, 24)}_${Math.max(0, Number(order.paymentAttemptNumber) || 0)}`;
    const paymentIdempotencyKey = order.paymentIdempotencyKey || serverStableKey;
    const orderIdempotencyKey = `sqord_${orderId.slice(0, 36)}`;
    
    logger.debug('API', 'Using idempotency key', {
      traceId: ctx.traceId,
      paymentIdempotencyKey,
      isExisting: !!order.paymentIdempotencyKey
    });
    
    // ========================================================================
    // FIX #4: ATOMIC STATUS TRANSITION (prevent race conditions)
    // CRITICAL: Only allow transition from PRE_PAYMENT_STATES
    // This ensures only ONE concurrent request can claim this order
    // ========================================================================
    const atomicTransition = await db.collection('orders').updateOne(
      { 
        id: orderId, 
        status: { $in: PRE_PAYMENT_STATES },
        paymentStatus: { $in: PRE_PAYMENT_STATES }
      },
      {
        $set: {
          status: 'payment_processing',
          paymentStatus: 'processing',
          paymentAttemptedAt: new Date().toISOString(),
          paymentIdempotencyKey: paymentIdempotencyKey,
          updatedAt: new Date().toISOString()
        }
      }
    );
    
    if (atomicTransition.matchedCount === 0) {
      // Another request already moved this order - check current status
      const refreshedOrder = await db.collection('orders').findOne({ id: orderId });
      
      if (refreshedOrder && PAID_STATUSES.includes(refreshedOrder.status)) {
        logger.info('API', 'Race condition prevented: Order was paid by concurrent request', {
          traceId: ctx.traceId,
          orderId
        });
        
        return json(
          { 
            success: false, 
            error: 'This order has already been paid.',
            alreadyPaid: true,
            orderId
          },
          409
        );
      }
      
      if (refreshedOrder?.status === 'payment_processing') {
        logger.info('API', 'Payment already in progress by another request', {
          traceId: ctx.traceId,
          orderId
        });
        
        return json(
          { 
            success: false, 
            error: 'Payment is currently being processed. Please wait a moment.',
            code: 'PAYMENT_IN_PROGRESS'
          },
          409
        );
      }
      // Never proceed to Square without owning the compare-and-set payment lock.
      return json({ success: false, code: 'ORDER_NOT_PAYABLE',
        error: 'Order payment status changed. Check your order before retrying.' }, 409);
    }
    
    // Refresh order data after atomic update
    order = await db.collection('orders').findOne({ id: orderId });
    
    // ========================================================================
    // FIX #5: AMOUNT VALIDATION (block any mismatch - use server-authoritative)
    // ========================================================================
    const expectedAmountCents = order.totalCents || 
                          (order.pricing?.total ? Math.round(order.pricing.total * 100) : 0) ||
                          (order.total ? Math.round(order.total * 100) : 0);
    
    // FIX P1-1: Always use server-authoritative amount, ignore client
    // Any discrepancy indicates tampering or stale client state
    // Old orders may predate a merchant price correction. The total stored
    // on such an order is not sufficient evidence that its price is approved.
    // Stop BEFORE contacting Square; the customer must create a fresh quote.
    const staleLine = findApprovedOrderPriceMismatch(order.items);
    if (staleLine) {
      await db.collection('orders').updateOne(
        { id: orderId },
        { $set: { status: 'pending', paymentStatus: 'pending', updatedAt: new Date().toISOString() } }
      );
      logger.warn('API', 'Blocked obsolete merchant price before payment', {
        traceId: ctx.traceId, orderId, item: staleLine.product,
      });
      return json({
        success: false,
        code: 'MERCHANT_PRICE_CHANGED',
        error: 'Product pricing has been updated. Please return to the cart and create a new order.',
      }, 409);
    }

    let validatedAmountCents = expectedAmountCents;
    
    if (expectedAmountCents && expectedAmountCents > 0) {
      const amountDifference = Math.abs(amountCents - expectedAmountCents);
      
      // Block ANY amount mismatch - even $0.01 (potential tampering or bug)
      if (amountDifference > 0) {
        logger.error('API', 'BLOCKED: Amount mismatch detected', { 
          traceId: ctx.traceId,
          orderId, 
          clientAmount: amountCents, 
          expectedAmount: expectedAmountCents,
          difference: amountDifference
        });
        
        Sentry.captureMessage('Payment amount mismatch blocked', {
          level: 'warning',
          tags: { api: 'payments', issue: 'amount_mismatch' },
          extra: { orderId, clientAmount: amountCents, expectedAmount: expectedAmountCents }
        });
        
        // Reset order status since we're not proceeding
        await db.collection('orders').updateOne(
          { id: orderId },
          { $set: { status: 'pending', paymentStatus: 'pending', updatedAt: new Date().toISOString() } }
        );
        
        return json(
          { 
            success: false, 
            error: 'Order total mismatch. Please refresh the page and try again.',
            code: 'AMOUNT_MISMATCH',
            expectedAmount: expectedAmountCents
          },
          409
        );
      }
      
      // Use server-authoritative amount
      validatedAmountCents = expectedAmountCents;
      
      // Warn for small differences but use server amount (authoritative)
      if (amountDifference > 1) {
        logger.warn('API', 'Minor payment amount mismatch (using server amount)', { 
          traceId: ctx.traceId,
          orderId, 
          clientAmount: amountCents, 
          expectedAmount: expectedAmountCents,
          difference: amountDifference
        });
      }
      
      validatedAmountCents = expectedAmountCents; // Server is authoritative
    } else {
      logger.error('API', 'Order has no valid server total; rejecting charge', {
        traceId: ctx.traceId, orderId
      });
      await db.collection('orders').updateOne(
        { id: orderId },
        { $set: { status: 'pending', paymentStatus: 'pending', updatedAt: new Date().toISOString() } }
      );
      return json({
        success: false,
        code: 'INVALID_SERVER_ORDER_TOTAL',
        error: 'We could not verify your order total. Please restart checkout.',
      }, 409);
    }
    
    // Square catalog admission is distinct from a curated website price.
    // Every stored product line must resolve to ONE active, location-present
    // Square variation with the exact currently approved unit price.
    // Never replace a missing catalog line with an ad-hoc product.
    const canonicalSquareLines: SquareCheckoutLine[] = [];
    const squareLocationId = String(process.env.SQUARE_LOCATION_ID || '').trim();
    let squareCatalogAdmissionFailure: string | null = !squareLocationId
      ? 'SQUARE_LOCATION_NOT_VERIFIED' : null;

    for (const it of Array.isArray(order.items) ? order.items : []) {
      if (squareCatalogAdmissionFailure) break;
      const variationId = canonicalVariationId(it);
      if (!variationId) {
        squareCatalogAdmissionFailure = 'CANONICAL_VARIATION_ID_MISSING_OR_CONFLICTING';
        break;
      }

      try {
        const fresh = await getCatalogObject(variationId);
        if (!fresh.success || !fresh.data?.object) {
          squareCatalogAdmissionFailure = 'SQUARE_VARIATION_READBACK_UNAVAILABLE';
          break;
        }
        const parentId = fresh.data.object.item_variation_data?.item_id;
        if (typeof parentId !== 'string' || !/^[A-Z0-9]{20,}$/i.test(parentId) ||
            !await verifyOrderMapping(db, it.productId, variationId, parentId)) {
          squareCatalogAdmissionFailure = 'SQUARE_VARIATION_PARENT_MAPPING_MISMATCH';
          break;
        }
        // The internal cached record is an index, not a canonical Square
        // ITEM. Re-read the parent from the same provider as its variation.
        const freshParent = await getCatalogObject(parentId);
        if (!freshParent.success || !freshParent.data?.object) {
          squareCatalogAdmissionFailure = 'SQUARE_VARIATION_PARENT_READBACK_UNAVAILABLE';
          break;
        }
        const certified = certifyCanonicalSquareVariation({
          item: it,
          catalogObject: fresh.data.object,
          mappedSquareItem: freshParent.data.object,
          locationId: squareLocationId,
        });
        if (!certified.valid) {
          squareCatalogAdmissionFailure = certified.code;
          break;
        }
        canonicalSquareLines.push(certified.line);
      } catch {
        squareCatalogAdmissionFailure = 'SQUARE_VARIATION_READBACK_UNAVAILABLE';
        break;
      }
    }
    if (canonicalSquareLines.length === 0 && !squareCatalogAdmissionFailure) {
      squareCatalogAdmissionFailure = 'SQUARE_ORDER_WITHOUT_VERIFIED_PRODUCTS';
    }
    if (squareCatalogAdmissionFailure) {
      await db.collection('orders').updateOne(
        { id: orderId, status: 'payment_processing', paymentStatus: 'processing' },
        { $set: { status: 'pending', paymentStatus: 'pending',
          paymentError: squareCatalogAdmissionFailure, updatedAt: new Date().toISOString() } }
      );
      return json({
        success: false, code: squareCatalogAdmissionFailure,
        error: 'The current batch needs a Square catalog check before payment. Please contact us to reserve it.',
      }, 409);
    }

    // A product-wide cached count can conceal an empty selected variation.
    // Read the provider's current IN_STOCK quantity for the exact variations
    // and configured location immediately before any external order/payment.
    // This is required but NOT a substitute for an atomic checkout hold.
    let squareStockAdmissionFailure: string | null = null;
    try {
      const liveCounts = await readSquareLiveInventory(
        canonicalSquareLines.map(line => line.catalogObjectId),
      );
      const liveAdmission = validateVariationStockForCheckout(canonicalSquareLines, liveCounts);
      if (!liveAdmission.valid) squareStockAdmissionFailure = liveAdmission.code;
    } catch {
      squareStockAdmissionFailure = 'SQUARE_INVENTORY_READBACK_UNAVAILABLE';
    }
    if (squareStockAdmissionFailure) {
      await db.collection('orders').updateOne(
        { id: orderId, status: 'payment_processing', paymentStatus: 'processing' },
        { $set: { status: 'pending', paymentStatus: 'pending',
          paymentError: squareStockAdmissionFailure, updatedAt: new Date().toISOString() } }
      );
      return json({
        success: false, code: squareStockAdmissionFailure,
        error: 'This variation has not been confirmed as available for checkout. Please contact us about the next batch.',
      }, 409);
    }

    // ========================================================================
    // CUSTOMER HANDLING
    // ========================================================================
    const customerInfo = customer || order?.customer;
    let squareCustomerId: string | undefined;
    
    if (customerInfo?.email) {
      try {
        const customerResult = await findOrCreateCustomer({
          email: customerInfo.email,
          givenName: customerInfo.name?.split(' ')[0]?.slice(0, 45),
          familyName: customerInfo.name?.split(' ').slice(1).join(' ')?.slice(0, 45),
          phoneNumber: customerInfo.phone,
          referenceId: `gratog_${orderId.slice(0, 35)}`
        });

        if (customerResult.success && customerResult.data?.customer) {
          squareCustomerId = customerResult.data.customer.id;
          logger.debug('API', `Customer ${customerResult.data.created ? 'created' : 'found'}`, { 
            customerId: squareCustomerId 
          });
        }
      } catch (custError) {
        logger.warn('API', 'Customer lookup failed, continuing without', { 
          error: custError instanceof Error ? custError.message : String(custError) 
        });
      }
    }
    
    // ========================================================================
    // SQUARE ORDER CREATION (if not already provided)
    // ========================================================================
    const storedSquareOrderId = order.squareOrderId || order.payment?.squareOrderId || order.metadata?.squareOrderId;

    if (storedSquareOrderId && existingSquareOrderId && storedSquareOrderId !== existingSquareOrderId) {
      logger.error('API', 'Square order ID mismatch', {
        traceId: ctx.traceId,
        orderId,
        storedSquareOrderId,
        requestSquareOrderId: existingSquareOrderId,
      });

      return json(
        {
          success: false,
          error: 'Order payment session mismatch. Please recreate your order.',
          code: 'SQUARE_ORDER_ID_MISMATCH',
        },
        409
      );
    }

    let squareOrderId = storedSquareOrderId || existingSquareOrderId;
    
    // Reject fallback Square order IDs — these are placeholders, not real Square orders
    if (squareOrderId?.startsWith('fallback_')) {
      logger.error('API', 'Rejecting fallback Square order ID', {
        traceId: ctx.traceId,
        orderId,
        squareOrderId,
      });
      
      await db.collection('orders').updateOne(
        { id: orderId },
        { $set: { status: 'pending', paymentStatus: 'pending', updatedAt: new Date().toISOString() } }
      );
      
      return json(
        {
          success: false,
          error: 'Order is not linked to a valid payment session. Please recreate your order.',
          code: 'INVALID_SQUARE_ORDER_ID',
        },
        400
      );
    }
    
    if (!squareOrderId) {
      // Provider variation price was read back against the approved stored
      // order immediately above. No ad-hoc product line or fallback total.
      const squareLineItems: OrderLineItem[] = canonicalSquareLines.map(line => ({
        catalogObjectId: line.catalogObjectId,
        name: line.name,
        quantity: line.quantity,
      }));

      if (Number(order.deliveryFeeCents || 0) > 0) {
        squareLineItems.push({
          name: order.fulfillmentType === 'shipping' ? 'Shipping' : 'Delivery',
          quantity: '1',
          basePriceMoney: { amount: Number(order.deliveryFeeCents), currency },
        });
      }

      // The Square order MUST contain the same charge total as our authoritative
      // server-priced order: gross items + fulfillment + tip - one chosen
      // promotion/coupon. Otherwise Square can reject a captured payment.
      const tipCents = Number(order.deliveryTipCents || 0);
      if (Number.isSafeInteger(tipCents) && tipCents > 0) {
        squareLineItems.push({
          name: 'Delivery tip',
          quantity: '1',
          basePriceMoney: { amount: tipCents, currency },
        });
      }
      const discountCents = Number(order.couponDiscountCents || 0);
      const orderLevelDiscounts = Number.isSafeInteger(discountCents) && discountCents > 0
        ? [{
            name: Number(order.lemonadePackDiscountCents || 0) > 0
              ? 'Lemonade pack savings' : 'Approved coupon discount',
            amountMoney: { amount: discountCents, currency },
          }]
        : [];

      const customerDisplayName =
        customerInfo?.name ||
        order.customerName ||
        [order.customer?.firstName, order.customer?.lastName].filter(Boolean).join(' ') ||
        'Taste of Gratitude Customer';
      const customerPhone = customerInfo?.phone || order.customerPhone || undefined;
      const squareFulfillments = buildSquareFulfillments(order, customerDisplayName, customerPhone);

      try {
        const orderResult = await createSquareOrder({
          referenceId: orderId,
          customerId: squareCustomerId,
          lineItems: squareLineItems,
          discounts: orderLevelDiscounts,
          fulfillments: squareFulfillments.length > 0 ? squareFulfillments : undefined,
          metadata: {
            localOrderId: orderId,
            orderNumber: order.orderNumber || '',
            customerEmail: customerInfo?.email || '',
            source: 'gratog_web',
          },
          idempotencyKey: orderIdempotencyKey,
        });

        if (orderResult.success && orderResult.data?.order) {
          squareOrderId = orderResult.data.order.id;
          logger.info('API', 'Square order created', {
            traceId: ctx.traceId,
            orderId,
            squareOrderId,
          });

          // Persist so future retries / webhooks can resolve the same Square order.
          await db.collection('orders').updateOne(
            { id: orderId },
            { $set: { squareOrderId, updatedAt: new Date().toISOString() } }
          );
        } else {
          logger.error('API', 'Failed to create Square order', {
            traceId: ctx.traceId,
            orderId,
            errors: orderResult.errors,
          });
        }
      } catch (orderError) {
        logger.error('API', 'Square order creation threw', {
          traceId: ctx.traceId,
          orderId,
          error: orderError instanceof Error ? orderError.message : String(orderError),
        });
      }
    }

    // If still missing after inline create attempt, refuse payment.
    if (!squareOrderId) {
      logger.error('API', 'Missing Square order ID — cannot process payment safely', {
        traceId: ctx.traceId,
        orderId,
      });

      await db.collection('orders').updateOne(
        { id: orderId },
        {
          $set: {
            status: 'pending',
            paymentStatus: 'pending',
            updatedAt: new Date().toISOString(),
          },
        }
      );

      return json(
        {
          success: false,
          error: 'Order is missing its payment link. Please recreate your order.',
          code: 'MISSING_SQUARE_ORDER_ID',
        },
        409
      );
    }
    
    // Existing Square orders must pass the same catalog-line check. Re-read
    // the provider order so old/ad-hoc or tampered lines can never bypass
    // canonical variation admission by supplying a stored squareOrderId.
    let squareOrderAdmissionFailure: string | null = null;
    try {
      const verifiedOrder = await getSquareOrder(squareOrderId);
      const admissible = verifyCanonicalSquareOrder({
        squareOrder: verifiedOrder.success ? (verifiedOrder.data?.order as any) : undefined,
        canonicalLines: canonicalSquareLines,
        referenceId: orderId,
        locationId: squareLocationId,
        totalCents: validatedAmountCents,
        fulfillmentFeeCents: Number(order.deliveryFeeCents || 0),
        tipCents: Number(order.deliveryTipCents ?? 0),
        taxCents: Number(order.taxCents ?? 0),
        discountCents: Number(order.couponDiscountCents ?? 0),
      });
      if (!admissible.valid) squareOrderAdmissionFailure = admissible.code;
      else if (verifiedOrder.data?.order?.id !== squareOrderId) squareOrderAdmissionFailure = 'SQUARE_ORDER_IDENTITY_MISMATCH';
    } catch {
      squareOrderAdmissionFailure = 'SQUARE_ORDER_READBACK_UNAVAILABLE';
    }
    if (squareOrderAdmissionFailure) {
      await db.collection('orders').updateOne(
        { id: orderId, status: 'payment_processing', paymentStatus: 'processing' },
        { $set: { status: 'pending', paymentStatus: 'pending',
          paymentError: squareOrderAdmissionFailure, updatedAt: new Date().toISOString() } }
      );
      return json({
        success: false, code: squareOrderAdmissionFailure,
        error: 'The payment details could not be verified with Square. Please contact us before paying.',
      }, 409);
    }

    // The one-order lock cannot prevent TWO different customers from paying
    // for the final unit. Deduct stock and claim this order in one transaction
    // BEFORE sending any charge to Square.
    let stockClaim;
    try {
      stockClaim = await reserveCheckoutInventory(db, client, {
        orderId, items: order.items || [],
        admitMenu: session => weeklyLinesAllowed(order.items, db, session),
      });
    } catch (stockError) {
      logger.error('API', 'Could not safely commit stock claim', {
        orderId, error: stockError instanceof Error ? stockError.message : String(stockError),
      });
      return json({ success: false, code: 'INVENTORY_RESERVATION_UNAVAILABLE',
        error: 'Stock could not be reserved safely. Check the order before trying again.' }, 503);
    }
    if (!stockClaim.valid) {
      await db.collection('orders').updateOne(
        { id: orderId, status: 'payment_processing', paymentStatus: 'processing' },
        { $set: { status: 'pending', paymentStatus: 'pending',
          paymentError: stockClaim.code, updatedAt: new Date().toISOString() } },
      );
      return json({ success: false, code: stockClaim.code,
        error: stockClaim.code === 'WEEKLY_MENU_CHANGED'
          ? 'Please return to /weekly-menu. A selection is no longer available.'
          : 'The requested quantity is no longer available. Please update your cart.' }, 409);
    }

    // ========================================================================
    // PROCESS SQUARE PAYMENT
    // ========================================================================
    const noteText = `Order ${order.orderNumber || orderId}`;
    const truncatedNote = noteText.length > 45 ? noteText.substring(0, 45) : noteText;
    
    logger.info('API', 'Processing Square payment', {
      traceId: ctx.traceId,
      amountCents: validatedAmountCents,
      orderId,
      squareOrderId,
      idempotencyKey: paymentIdempotencyKey
    });
    
    const paymentResult = await createPayment({
      sourceId,
      amountCents: validatedAmountCents,
      currency,
      orderId: squareOrderId,
      customerId: squareCustomerId,
      note: truncatedNote,
      referenceId: orderId, // Local order ID for webhook mapping
      buyerEmailAddress: customerInfo?.email,
      idempotencyKey: paymentIdempotencyKey
    });

    if (!paymentResult.success || !paymentResult.data?.payment) {
      const errorDetail = paymentResult.errors?.[0]?.detail || 'Payment processing failed';
      const errorCode = paymentResult.errors?.[0]?.code || 'UNKNOWN';

      logger.error('API', 'Square payment failed', {
        traceId: ctx.traceId,
        errorCode,
        errorDetail,
        errors: paymentResult.errors
      });
      
      // Only a DEFINITE provider decline permits inventory release and a
      // new Square idempotency key. Network timeouts or provider errors may
      // have captured funds; keep the claim and reconcile, never retry blind.
      const definiteDecline = new Set([
        'CARD_DECLINED', 'GENERIC_DECLINE', 'INSUFFICIENT_FUNDS',
        'CVV_FAILURE', 'ADDRESS_VERIFICATION_FAILURE', 'EXPIRED_CARD',
        'INVALID_CARD', 'INVALID_EXPIRATION', 'INVALID_POSTAL_CODE',
        'UNSUPPORTED_CARD_BRAND', 'INVALID_CARD_DATA',
      ]).has(errorCode);
      if (!definiteDecline) {
        logger.error('API', 'Ambiguous Square result: stock claim retained pending reconciliation', {
          orderId, errorCode,
        });
        return json({ success: false, code: 'PAYMENT_RECONCILIATION_REQUIRED',
          error: 'We could not confirm your payment. Your order is held for verification; please do not pay again.' }, 503);
      }
      try {
        const released = await releaseCheckoutInventory(db, client, orderId, 'square_explicit_decline');
        if (!released) throw new Error('The original checkout hold is no longer reserved');
      } catch (releaseError) {
        logger.error('API', 'Stock release failed after confirmed decline', {
          orderId, error: releaseError instanceof Error ? releaseError.message : String(releaseError),
        });
        return json({ success: false, code: 'INVENTORY_RELEASE_RECONCILIATION_REQUIRED',
          error: 'Payment was declined but inventory could not be safely reopened. Contact support before retrying.' }, 503);
      }
      const reset = await db.collection('orders').updateOne(
        { id: orderId, status: 'payment_processing', paymentStatus: 'processing', paymentIdempotencyKey },
        {
          $set: {
            status: 'PENDING_PAYMENT',  // Standardized status
            paymentStatus: 'PENDING',    // Standardized payment status
            paymentError: errorDetail,
            paymentErrorCode: errorCode,
            updatedAt: new Date().toISOString()
          },
          // Square explicitly declined/rejected this attempt: advance the
          // key generation only for a KNOWN failure. Ambiguous network
          // outcomes retain the same key for safe reconciliation.
          $inc: { paymentAttemptNumber: 1 },
          $unset: { paymentIdempotencyKey: '' }
        }
      );

      if (reset.modifiedCount !== 1) {
        return json({ success: false, code: 'PAYMENT_RECONCILIATION_REQUIRED',
          error: 'Your order status changed. Check it before trying another payment.' }, 503);
      }
      const userMessage = getPaymentErrorMessage(errorCode, errorDetail);

      return json(
        { 
          success: false, 
          error: userMessage, 
          code: errorCode
        },
        400
      );
    }

    const payment = paymentResult.data.payment;
    if (!payment.id || payment.orderId !== squareOrderId ||
        payment.locationId !== squareLocationId || payment.referenceId !== orderId) {
      return json({ success: false, code: 'PAYMENT_RECONCILIATION_REQUIRED',
        error: 'We could not confirm the payment identity. Please do not pay again.' }, 503);
    }
    // A completed provider payment with an unexpected amount must never be
    // recorded as a successful purchase or release the reserved stock.
    // Keep the order in reconciliation state for staff/provider verification.
    const capturedAmount = Number(payment.amountMoney?.amount);
    const capturedCurrency = String(payment.amountMoney?.currency || '').toUpperCase();
    if (payment.status === 'COMPLETED'
        && (!Number.isSafeInteger(capturedAmount)
          || capturedAmount !== validatedAmountCents
          || capturedCurrency !== 'USD')) {
      logger.error('API', 'CRITICAL: Captured Square payment does not match the order total', {
        orderId, squarePaymentId: payment.id, expectedAmountCents: validatedAmountCents,
        capturedAmountCents: capturedAmount,
      });
      Sentry.captureMessage('Square checkout payment amount mismatch after capture', {
        level: 'error', extra: { orderId, squarePaymentId: payment.id },
      });
      return json({ success: false, code: 'CAPTURED_AMOUNT_RECONCILIATION_REQUIRED',
        error: 'The payment requires manual verification. Please do not submit another payment.' }, 503);
    }
    const isCompleted = payment.status === 'COMPLETED';
    
    logger.info('API', 'Square payment completed', {
      traceId: ctx.traceId,
      duration: ctx.durationMs(),
      paymentId: payment.id,
      status: payment.status,
      amountMoney: payment.amountMoney,
      receiptUrl: payment.receiptUrl
    });
    
    // ========================================================================
    // PERSIST PAYMENT RECORD (for idempotency checks and audit)
    // ========================================================================
    try {
      const paymentData = {
        squarePaymentId: payment.id,
        status: payment.status,
        amountCents: payment.amountMoney?.amount,
        currency: payment.amountMoney?.currency,
        receiptUrl: payment.receiptUrl,
        receiptNumber: payment.receiptNumber,
        cardBrand: payment.cardDetails?.card?.cardBrand,
        cardLast4: payment.cardDetails?.card?.last4,
        metadata: {
          orderId,
          orderNumber: order.orderNumber,
          squareOrderId,
          squareCustomerId,
          customer: customerInfo ? {
            email: customerInfo.email,
            name: customerInfo.name,
            phone: customerInfo.phone
          } : null,
          customerEmail: customerInfo?.email,
          idempotencyKey: paymentIdempotencyKey,
          createdAt: new Date().toISOString(),
          traceId: ctx.traceId
        },
        idempotencyKey: `payment_record_${payment.id}`
      };
      
      await persistWithFallback(
        async () => {
          await db.collection('payment_records').insertOne(paymentData);
        },
        paymentData,
        { type: 'payment', id: payment.id }
      );
    } catch (persistError) {
      // Critical: Payment succeeded but record failed - alert
      logger.error('API', 'CRITICAL: Payment record persistence failed', { 
        paymentId: payment.id, 
        orderId,
        error: persistError instanceof Error ? persistError.message : String(persistError) 
      });
      
      Sentry.captureException(persistError, {
        tags: { api: 'payments', severity: 'critical', issue: 'payment_record_failed' },
        extra: { paymentId: payment.id, orderId }
      });
    }
    
    // ========================================================================
    // UPDATE ORDER STATUS
    // ========================================================================
    try {
      await db.collection('orders').updateOne(
        { id: orderId },
        { 
          $set: {
            status: isCompleted ? 'CONFIRMED' : 'payment_processing',  // Use standardized status
            paymentStatus: isCompleted ? 'PAID' : 'processing',        // Use standardized payment status
            squarePaymentId: payment.id,
            squareOrderId,
            squareCustomerId,
            paidAt: isCompleted ? new Date().toISOString() : undefined,
            receiptUrl: payment.receiptUrl,
            cardBrand: payment.cardDetails?.card?.cardBrand,
            cardLast4: payment.cardDetails?.card?.last4,
            updatedAt: new Date().toISOString()
          }
        }
      );

      // Preserve first payment evidence - firstPaidAt must never be overwritten
      if (isCompleted) {
        await db.collection('orders').updateOne(
          { id: orderId, firstPaidAt: { $exists: false } },
          {
            $set: {
              firstPaidAt: new Date().toISOString(),
              firstPaidSource: 'payment_api',
            }
          }
        );
      }
    } catch (updateError) {
      logger.error('API', 'Order status update failed after successful payment', { 
        orderId,
        paymentId: payment.id,
        error: updateError instanceof Error ? updateError.message : String(updateError) 
      });
      
      Sentry.captureException(updateError, {
        tags: { api: 'payments', severity: 'high', issue: 'order_update_failed' },
        extra: { paymentId: payment.id, orderId }
      });
    }

    // ========================================================================
    // FIRST-PARTY INVENTORY DECREMENT
    // Keep inventory in sync with successful payments (idempotent by orderId)
    // ========================================================================
    try {
      if (isCompleted) {
        const inventoryResult = await consumeInventoryForPaidOrder(db, {
          orderId,
          orderNumber: order.orderNumber,
          items: order.items || [],
          actor: 'payment_capture',
          requireReservation: Boolean(order.checkoutAttemptKey),
        });

        logger.info('API', 'Inventory updated after payment', {
          orderId,
          paymentId: payment.id,
          debited: inventoryResult.debited,
          skipped: inventoryResult.skipped,
        });
      }
    } catch (inventoryError) {
      logger.error('API', 'Inventory decrement failed after successful payment', {
        orderId,
        paymentId: payment.id,
        error: inventoryError instanceof Error ? inventoryError.message : String(inventoryError),
      });

      Sentry.captureException(inventoryError, {
        tags: { api: 'payments', severity: 'high', issue: 'inventory_decrement_failed' },
        extra: { paymentId: payment.id, orderId },
      });
      
      // FIX P2-4: Retry inventory decrement once after short delay
      // This handles transient DB connection issues
      setTimeout(async () => {
        try {
          logger.info('API', 'Retrying inventory decrement', { orderId, paymentId: payment.id });
          const retryResult = await consumeInventoryForPaidOrder(db, {
            orderId,
            orderNumber: order.orderNumber,
            items: order.items || [],
            actor: 'payment_capture_retry',
            requireReservation: Boolean(order.checkoutAttemptKey),
          });
          logger.info('API', 'Inventory retry succeeded', { 
            orderId, 
            debited: retryResult.debited,
            skipped: retryResult.skipped 
          });
        } catch (retryError) {
          logger.error('API', 'Inventory retry failed', {
            orderId,
            error: retryError instanceof Error ? retryError.message : String(retryError),
          });
        }
      }, 5000); // 5 second delay before retry
    }
    
    // ========================================================================
    // FIX #6: SEND EMAIL WITH ATOMIC DEDUPLICATION
    // Claim the right to send email atomically BEFORE sending
    // This prevents race conditions between API and webhooks
    // ========================================================================
    try {
      if (customerInfo?.email && isCompleted) {
        // ATOMIC CLAIM: Only one process can claim email sending rights
        const emailClaimTime = new Date().toISOString();
        const emailClaim = await db.collection('orders').updateOne(
          { 
            id: orderId, 
            customerNotificationRecoveryHold: { $ne: true },
            emailSentAt: { $exists: false } // Only if no email sent yet
          },
          { 
            $set: { emailSentAt: emailClaimTime } 
          }
        );
        
        if (emailClaim.modifiedCount === 0) {
          // Another process already claimed or sent email
          logger.debug('API', 'Email already sent/claimed by another process, skipping', { orderId });
        } else {
          // We won the claim - send email now
          const emailResult = await sendOrderConfirmationEmail({
            id: orderId,
            orderNumber: order.orderNumber || orderId,
            customer: {
              email: customerInfo.email,
              name: customerInfo.name || 'Customer',
              phone: customerInfo.phone
            },
            items: order.items || [],
            pricing: {
              subtotal: order.pricing?.subtotal || validatedAmountCents / 100,
              total: validatedAmountCents / 100,
              deliveryFee: order.pricing?.deliveryFee || 0,
              tax: order.pricing?.tax || 0
            },
            fulfillment: order.fulfillment || { type: 'pickup' },
            payment: {
              receiptUrl: payment.receiptUrl,
              cardBrand: payment.cardDetails?.card?.cardBrand,
              cardLast4: payment.cardDetails?.card?.last4
            }
          });
          
          // @ts-ignore — type fix needed
          if (emailResult.success) {
            logger.info('API', 'Order confirmation email sent', { orderId, to: customerInfo.email });
          } else {
            logger.warn('API', 'Order confirmation email failed after claim', { 
              orderId, 
              // @ts-ignore — type fix needed
              error: emailResult.error 
            });
            // Note: emailSentAt is already set, so email won't be retried automatically
            // This is intentional to prevent spam; manual resend can be triggered if needed
          }
        }
      }
    } catch (notifyError) {
      logger.warn('API', 'Notification failed', { 
        orderId,
        error: notifyError instanceof Error ? notifyError.message : String(notifyError) 
      });
    }
    
    // ========================================================================
    // STAFF NOTIFICATION — Alert merchant on new orders (dedup with staffNotifiedAt)
    // ========================================================================
    try {
      if (isCompleted && !order.staffNotifiedAt) {
        const staffResult = await claimAndNotifyStaffOrder(db, orderId, {
          orderNumber: order.orderNumber || orderId,
          customer: {
            name: customerInfo?.name || 'Customer',
            email: customerInfo?.email || '',
            phone: customerInfo?.phone || 'Not provided'
          },
          items: order.items || [],
          pricing: order.pricing || { subtotal: validatedAmountCents / 100, total: validatedAmountCents / 100 },
          fulfillmentType: order.fulfillment?.type || order.fulfillmentType || 'pickup_market',
          fulfillment: order.fulfillment || {},
          deliveryAddress: order.deliveryAddress || order.fulfillment?.deliveryAddress,
          deliveryDistance: order.deliveryDistance,
          meetUpDetails: order.meetUpDetails,
          createdAt: order.createdAt || new Date().toISOString()
        });

        if (staffResult.sent) {
          logger.info('API', 'Staff notification sent', { orderId });
        } else {
          logger.debug('API', 'Staff notification already handled or in progress', { orderId });
        }
      }
    } catch (staffNotifyError) {
      logger.warn('API', 'Staff notification failed (non-critical)', {
        orderId,
        error: staffNotifyError instanceof Error ? staffNotifyError.message : String(staffNotifyError)
      });
    }
    
    // ========================================================================
    // PAID-ONCE SIDE EFFECTS — rewards + coupon usage + customer LTV
    //
    // All financial side effects below run AT MOST ONCE per order. We claim
    // an atomic flag `paidEffectsAppliedAt` on the order document; only the
    // process that wins the claim performs the increments. Duplicate Square
    // callbacks, browser refreshes, double clicks, and webhook retries all
    // see `matchedCount=0` and silently no-op.
    // ========================================================================
    const paidEffectsClaim = isCompleted
      ? await db.collection('orders').updateOne(
          { id: orderId, paidEffectsAppliedAt: { $exists: false } },
          { $set: { paidEffectsAppliedAt: new Date().toISOString() } }
        )
      : { modifiedCount: 0 };

    if (paidEffectsClaim.modifiedCount > 0) {
      // ----- 1) Rewards ----------------------------------------------------
      try {
        if (customerInfo?.email && rewardsSystem) {
          const pointsToAward = Math.ceil(validatedAmountCents / 100);
          await rewardsSystem.addPoints(
            customerInfo.email,
            pointsToAward,
            'purchase',
            { orderId, amountCents: validatedAmountCents }
          );
        }
      } catch (rewardsError) {
        logger.warn('API', 'Rewards failed', {
          error: rewardsError instanceof Error ? rewardsError.message : String(rewardsError),
        });
      }

      // ----- 2) Coupon usage ----------------------------------------------
      // Canonical coupon location is `order.appliedCoupon.code` (written by
      // /api/orders/create). The old `order.coupon.code` path is kept as a
      // backward-compatible fallback only for legacy orders.
      const couponCode =
        order?.appliedCoupon?.code ||
        (order as any)?.coupon?.code ||
        null;

      if (couponCode) {
        try {
          const code = String(couponCode).toUpperCase();
          // Use $inc usedCount AND set isUsed:true so single-use and
          // multi-use coupons both behave correctly. Filter on orderId
          // absence in usageHistory so this whole block is idempotent.
          const couponResult = await db.collection('coupons').updateOne(
            {
              code,
              'usageHistory.orderId': { $ne: orderId },
            },
            {
              $inc: { usedCount: 1 },
              $set: {
                isUsed: true,
                lastUsedAt: new Date(),
                lastOrderId: orderId,
                lastPaymentId: payment.id,
              },
              $push: {
                usageHistory: {
                  orderId,
                  customerEmail: customerInfo?.email || null,
                  usedAt: new Date(),
                  paymentId: payment.id,
                  amountCents: validatedAmountCents,
                },
              },
            } as any
          );

          if (couponResult.modifiedCount > 0) {
            logger.info('API', 'Coupon marked as used', { code, orderId });
          } else {
            logger.warn('API', 'Coupon already used for this order (idempotent)', {
              code,
              orderId,
            });
          }
        } catch (couponError) {
          logger.error('API', 'CRITICAL: Failed to mark coupon as used - possible reuse risk', {
            orderId,
            couponCode,
            error: couponError instanceof Error ? couponError.message : String(couponError),
          });
          Sentry.captureException(couponError, {
            tags: { api: 'payments', severity: 'high', issue: 'coupon_not_marked_used' },
            extra: { orderId, couponCode, paymentId: payment.id },
          });
        }
      }

      // ----- 3) Customer LTV ----------------------------------------------
      // Moved here from /api/orders/create (was inflating LTV for abandoned
      // checkouts). Increments at most once per order because of the
      // paidEffectsAppliedAt claim above.
      if (customerInfo?.email) {
        try {
          await db.collection('customers').updateOne(
            { email: customerInfo.email },
            {
              $inc: {
                totalOrders: 1,
                totalSpent: validatedAmountCents / 100,
              },
              $set: {
                lastPaidAt: new Date(),
                lastPaidOrderId: orderId,
                updatedAt: new Date(),
              },
            }
          );
        } catch (ltvError) {
          logger.warn('API', 'Customer LTV increment failed', {
            orderId,
            error: ltvError instanceof Error ? ltvError.message : String(ltvError),
          });
        }
      }
    } else if (isCompleted) {
      logger.debug('API', 'Paid-once side effects already applied for this order', {
        orderId,
      });
    }
    
    // ========================================================================
    // SUCCESS RESPONSE
    // ========================================================================
    const orderAccessToken = generateOrderAccessToken({
      orderId,
      customerEmail: customerInfo?.email || order.customer?.email,
      ttlMs: ORDER_ACCESS_TOKEN_TTL_MS,
    });

    // Square APPROVED is only an authorization. Never announce a paid order
    // or grant a success redirect before funds are captured (COMPLETED).
    if (!isCompleted) {
      return json({
        success: false,
        code: 'PAYMENT_CAPTURE_PENDING',
        error: 'Payment is authorized but not captured yet. Check your order status before retrying.',
        orderId,
      }, 409);
    }

    return json({
      success: true,
      payment: {
        id: payment.id,
        status: payment.status,
        amountCents: payment.amountMoney?.amount,
        currency: payment.amountMoney?.currency,
        receiptUrl: payment.receiptUrl,
        receiptNumber: payment.receiptNumber,
        cardLast4: payment.cardDetails?.card?.last4,
        cardBrand: payment.cardDetails?.card?.cardBrand
      },
      orderId,
      orderNumber: order.orderNumber,
      orderAccessToken,
      orderAccessTokenExpiresAt: orderAccessToken
        ? new Date(Date.now() + ORDER_ACCESS_TOKEN_TTL_MS).toISOString()
        : null,
      message: 'Payment processed successfully'
    });
    
  } catch (error) {
    console.error('[Payment] Error:', error);
    
    Sentry.captureException(error, {
      tags: { api: 'payments', component: 'square_payment' },
      contexts: { payment: { traceId: ctx.traceId, duration: ctx.durationMs() } }
    });
    
    logger.error('API', 'Payment processing failed', {
      traceId: ctx.traceId,
      duration: ctx.durationMs(),
      error: error instanceof Error ? error.message : String(error)
    });
    
    return json(
      {
        success: false,
        error: 'The payment result could not be verified. Do not submit another payment; check your order status or contact support.',
        code: 'PAYMENT_PROCESSING_UNAVAILABLE'
      },
      500
    );
  }
}

// GET endpoint to retrieve payment status
// @ts-ignore — not all paths return
export async function GET(request: NextRequest) {
  const ctx = new RequestContext();
  const json = (payload: Record<string, unknown>, status = 200) =>
    NextResponse.json({ ...payload, traceId: ctx.traceId }, { status });

  try {
    const { searchParams } = new URL(request.url);
    const paymentId = searchParams.get('paymentId');
    const orderId = searchParams.get('orderId');
    const orderAccessToken = searchParams.get('token');

    if (tursoPreviewSelected()) {
      try {
        const {getTursoPreviewBuyerPaymentStatus}=await import('@/lib/checkout/turso-preview-buyer.mjs');
        return json(await getTursoPreviewBuyerPaymentStatus({orderId,orderAccessToken}));
      } catch(error) {
        const code=error instanceof TursoPreviewRefusal ? error.code : 'TURSO_ORDER_STATUS_UNAVAILABLE';
        const status=error instanceof TursoPreviewRefusal ? error.status : 503;
        return json({success:false,code,error:'Order status is temporarily unavailable.'},status);
      }
    }
    
    if (!paymentId && !orderId) {
      return json({ error: 'Payment ID or Order ID is required' }, 400);
    }

    const auth = await verifyRequestAuthentication(request, { allowPublic: true });

    if (paymentId) {
      if (!isInternalPrincipal(auth)) {
        return json({ error: 'Unauthorized' }, 401);
      }

      const result = await getSquarePayment(paymentId);
      if (!result.success) {
        return json({ error: 'Payment not found' }, 404);
      }

      const payment = result.data?.payment;
      return json({
        success: true,
        payment: {
          id: payment?.id,
          status: payment?.status,
          amountCents: payment?.amountMoney?.amount,
          currency: payment?.amountMoney?.currency,
          receiptUrl: payment?.receiptUrl,
          cardLast4: payment?.cardDetails?.card?.last4,
          cardBrand: payment?.cardDetails?.card?.cardBrand
        }
      });
    }

    if (orderId) {
      const { db } = await connectToDatabase();
      const order = await db.collection('orders').findOne({ id: orderId });
      
      if (!order) {
        return json({ error: 'Order not found' }, 404);
      }

      const tokenClaims = verifyOrderAccessToken(orderAccessToken, {
        expectedOrderId: orderId,
        expectedEmail: order.customer?.email || null,
      });

      const authorized = Boolean(tokenClaims) || canAccessOrder(auth, order);
      if (!authorized) {
        return json({ error: 'Unauthorized' }, 401);
      }

      let paymentRecord = await db.collection('payment_records').findOne(
        { 'metadata.orderId': orderId },
        { sort: { createdAt: -1 } }
      );

      // Migration fallback for older records.
      if (!paymentRecord) {
        paymentRecord = await db.collection('payments').findOne(
          { 'metadata.orderId': orderId },
          { sort: { createdAt: -1 } }
        );
        if (paymentRecord) {
          logger.warn('API', 'Payment found in legacy "payments" collection (GET) — migration incomplete', {
            traceId: ctx.traceId,
            orderId,
          });
        }
      }

      return json({
        success: true,
        order: {
          id: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          paymentStatus: order.paymentStatus,
          paidAt: order.paidAt,
          receiptUrl:
            order.receiptUrl ||
            paymentRecord?.receiptUrl ||
            order.payment?.receiptUrl ||
            null,
        },
        payment: paymentRecord
          ? {
              id: paymentRecord.squarePaymentId,
              status: paymentRecord.status,
              amountCents: paymentRecord.amountCents,
              currency: paymentRecord.currency || 'USD',
              receiptUrl: paymentRecord.receiptUrl,
              cardLast4: paymentRecord.cardLast4,
              cardBrand: paymentRecord.cardBrand,
            }
          : undefined,
      });
    }

  } catch (error) {
    console.error('[Payment GET] Error:', error);
    return json({ error: 'Failed to retrieve payment status' }, 500);
  }
}

function getPaymentErrorMessage(code: string, detail: string): string {
  const errorMap: Record<string, string> = {
    'CARD_DECLINED': 'Your card was declined. Please try a different payment method.',
    'CVV_FAILURE': 'The CVV code is incorrect. Please check and try again.',
    'INVALID_EXPIRATION': 'The card expiration date is invalid.',
    'INSUFFICIENT_FUNDS': 'Insufficient funds. Please try a different card.',
    'CARD_NOT_SUPPORTED': 'This card type is not supported.',
    'INVALID_CARD': 'Invalid card details. Please check and try again.',
    'GENERIC_DECLINE': 'Payment declined. Please try a different payment method.',
    'INVALID_POSTAL_CODE': 'The postal code does not match the card.',
    'INVALID_ACCOUNT': 'The card account is invalid.',
    'CARD_EXPIRED': 'This card has expired. Please use a different card.',
    'BAD_EXPIRATION': 'The expiration date is invalid.',
    'PAN_FAILURE': 'Invalid card number. Please check and try again.',
    'ADDRESS_VERIFICATION_FAILURE': 'Address verification failed. Please check your billing address.',
    'IDEMPOTENCY_KEY_REUSED': 'This payment was already processed. Please check your order status.',
  };

  return errorMap[code] || detail || 'Payment could not be processed. Please try again.';
}
