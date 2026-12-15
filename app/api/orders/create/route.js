export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import {tursoPreviewSelected,TursoPreviewRefusal} from '@/lib/checkout/turso-preview-runtime.mjs';
import {createTursoPreviewBuyerOrder} from '@/lib/checkout/turso-preview-buyer.mjs';
import { connectToDatabase } from '@/lib/db-optimized';
import { createOrReuseCheckoutOrder, CheckoutAttemptConflictError, CheckoutAttemptPendingError } from '@/lib/checkout/single-order';
import { validateCheckoutFulfillment, validateMarketOnlyFulfillment } from '@/lib/order-admission';
import { weeklyLinesAllowed } from '@/lib/menus/weekly-policy';
import { createOrderAtomic } from '@/lib/transactions';
import { createHash, randomUUID } from 'crypto';
import {
  getIdempotencyKeyFromHeaders,
  isValidIdempotencyKey,
} from '@/lib/idempotency';
import { generateOrderAccessToken } from '@/lib/order-access-token';
import { priceCart, CartPricingError } from '@/lib/cart-pricing';
import { checkDeliveryRadius } from '@/lib/delivery-radius';
import { calculateDistanceBasedDeliveryFee } from '@/lib/delivery-fees';
import { shippingMethods } from '@/adapters/fulfillmentAdapter';
import { validateGeorgiaDestination } from '@/lib/georgia-orders';

// Order access token TTL — must outlive the longest realistic checkout session.
// Payment route uses 30m; we use the same so the token survives until pay click.
const ORDER_ACCESS_TOKEN_TTL_MS = 30 * 60 * 1000;

// Reduce duplicate pricing/transaction work for concurrent, identical guest
// requests on this worker. Never cache completed orders. The database unique
// index and original request fingerprint still arbitrate across workers.
const creating = new Map();

export async function POST(request) {
  try {
    const orderData = await request.json();

    // Check for idempotency key
    const idempotencyKey = getIdempotencyKeyFromHeaders(request.headers);
    if (!idempotencyKey || !isValidIdempotencyKey(idempotencyKey)) {
      return NextResponse.json(
        { success: false, code: 'IDEMPOTENCY_KEY_REQUIRED', error: 'A secure order attempt ID is required. Please refresh checkout.' },
        { status: 400 }
      );
    }

    // Validate required fields
    if (!orderData.customer || !orderData.cart || orderData.cart.length === 0) {
      return NextResponse.json(
        {
          error: 'Customer information and cart items are required',
          received: {
            customer: !!orderData.customer,
            cart: !!orderData.cart,
            cartLength: orderData.cart?.length,
          },
        },
        { status: 400 }
      );
    }

    // Isolated, explicitly enabled feature Preview uses Turso exclusively.
    // Any missing Preview credential or unsupported delivery mode fails closed;
    // production continues the existing Mongo-backed checkout below.
    if (tursoPreviewSelected()) {
      const payload=await createTursoPreviewBuyerOrder(orderData,idempotencyKey);
      return NextResponse.json(payload);
    }

    const flightKey = createHash('sha256').update(JSON.stringify([idempotencyKey, orderData])).digest('hex');
    let flight = creating.get(flightKey);
    if (!flight) {
      if (creating.size >= 512) return await admitMongoOrder(orderData, idempotencyKey);
      flight = admitMongoOrder(orderData, idempotencyKey)
        .then(async response => ({
          body: await response.text(), status: response.status, headers: response.headers,
        })).finally(() => creating.delete(flightKey));
      creating.set(flightKey, flight);
    }
    const {body, status, headers} = await flight;
    return new NextResponse(body, {status, headers});
  } catch (error) {
    if (error instanceof TursoPreviewRefusal) {
      return NextResponse.json({success:false,code:error.code,error:'This checkout option is temporarily unavailable. No charge was made.'},{status:error.status});
    }
    if (error instanceof CheckoutAttemptConflictError || error?.code === 'CHECKOUT_ATTEMPT_CONFLICT' || error?.code === 'CHECKOUT_LEDGER_MISSING') {
      return NextResponse.json({success:false,code:'CHECKOUT_ATTEMPT_CONFLICT',error:'This checkout attempt cannot be reused for a different cart.'},{status:409});
    }
    if (error instanceof CheckoutAttemptPendingError) {
      return NextResponse.json({ success: false, code: 'ORDER_ALREADY_PROCESSING', error: error.message },
        { status: 409, headers: { 'Retry-After': '2', 'Cache-Control': 'no-store' } });
    }
    console.error('Create order error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to create order',
        // Never disclose internal database, provider or order-control details.
        code: 'ORDER_CREATE_UNAVAILABLE',
      },
      { status: 500 }
    );
  }
}

async function admitMongoOrder(orderData, idempotencyKey) {
    const fulfillmentAdmission = validateCheckoutFulfillment(orderData);
    if (!fulfillmentAdmission.valid) {
      return NextResponse.json({ success: false, code: fulfillmentAdmission.code,
        error: fulfillmentAdmission.message }, { status: 422 });
    }

    // Fulfillment restrictions must be checked before creating a payable order.
    if (isShippingFulfillment(orderData.fulfillmentType) || isDeliveryFulfillment(orderData.fulfillmentType)) {
      const destination = isShippingFulfillment(orderData.fulfillmentType)
        ? orderData.shippingAddress : orderData.deliveryAddress;
      const eligibility = validateGeorgiaDestination(destination);
      if (!eligibility.valid) {
        return NextResponse.json({ success: false, code: eligibility.code, error: eligibility.message }, { status: 422 });
      }
    }

    // -----------------------------------------------------------------------
    // SERVER-AUTHORITATIVE PRICING.
    // Everything money-related is rebuilt from the catalog. Any subtotal,
    // total, price, or couponDiscount sent by the client is IGNORED. This is
    // the underpayment fix; see lib/cart-pricing.ts and docs REVENUE risk R-C1.
    // -----------------------------------------------------------------------
    let pricing;
    let fulfillmentQuote = null;
    try {
      const couponCode =
        orderData.appliedCoupon?.code ||
        orderData.couponCode ||
        null;
      const tipCents = isShippingFulfillment(orderData.fulfillmentType)
        ? 0
        : dollarsToCents(orderData.deliveryTip);

      const basePricing = await priceCart({
        items: orderData.cart,
        couponCode,
        deliveryFeeCents: 0,
        tipCents,
      });

      // Product pickup restrictions are enforced from server-priced catalog
      // lines. The client cannot turn a market-only product into a shippable one.
      if ((isShippingFulfillment(orderData.fulfillmentType) || isDeliveryFulfillment(orderData.fulfillmentType))
          && basePricing.items.some((line) => line.isPreorder || line.marketExclusive)) {
        throw new CartPricingError(
          'MARKET_PICKUP_REQUIRED',
          'One or more items in your cart are available for market pickup only. Choose pickup or remove those items before requesting Georgia delivery or shipping.',
          422
        );
      }

      const admission = validateMarketOnlyFulfillment(orderData, basePricing.items);
      if (!admission.valid) throw new CartPricingError(admission.code, admission.message, 422);

      fulfillmentQuote = await quoteServerFulfillment(orderData, basePricing.subtotal);

      pricing = await priceCart({
        items: orderData.cart,
        couponCode,
        deliveryFeeCents: fulfillmentQuote.feeCents,
        tipCents,
      });
      const finalAdmission = validateMarketOnlyFulfillment(orderData, pricing.items);
      if (!finalAdmission.valid) throw new CartPricingError(finalAdmission.code, finalAdmission.message, 422);
      if (basePricing.subtotalCents !== pricing.subtotalCents) {
        throw new CartPricingError('PRICE_CHANGED', 'Prices changed. Please refresh your cart.', 409);
      }
      if (!(await weeklyLinesAllowed(pricing.items))) {
        throw new CartPricingError('WEEKLY_MENU_CHANGED', 'Please return to /weekly-menu. A selection is no longer available.', 409);
      }
    } catch (err) {
      if (err instanceof CartPricingError) {
        return NextResponse.json(
          {
            success: false,
            error: err.message,
            code: err.code,
            details: err.details,
          },
          { status: err.status }
        );
      }
      if (err.status) {
        return NextResponse.json(
          {
            success: false,
            error: err.message,
            code: err.code || 'DELIVERY_QUOTE_FAILED',
          },
          { status: err.status }
        );
      }
      throw err;
    }

    // Bind retries to both the requested basket and server-verified identities,
    // quantities, prices and fulfillment charges. Never reuse a changed quote.
    const checkoutRequestFingerprint = createHash('sha256').update(JSON.stringify({
      orderData, lines: pricing.items.map(line => [line.productId, line.variationId, line.unitPriceCents,
        line.quantity, line.isPreorder, line.marketExclusive]),
      total: pricing.totalCents, tax: pricing.taxCents, fee: pricing.deliveryFeeCents,
      discount: pricing.discountCents, tip: pricing.tipCents,
    })).digest('hex');
    const preorderOrder = pricing.items.some(line => line.isPreorder);
    const orderId = randomUUID();
    const timestamp = new Date();
    const storedFulfillment = buildStoredFulfillment(orderData, fulfillmentQuote);

    // Build order object — pricing comes from the server, not the client.
    const enhancedOrder = {
      id: orderId,
      // Protected by a unique MongoDB index; never dedupe with a read-then-write cache.
      checkoutAttemptKey: idempotencyKey,
      checkoutRequestFingerprint,
      preorderOrder,
      preorderAcknowledged: preorderOrder && orderData.preorderAcknowledged === true,
      preorderTermsVersion: preorderOrder ? orderData.preorderTermsVersion : null,
      customerId: orderData.customer?.email || null,
      customerEmail: orderData.customer?.email,
      customerName: orderData.customer?.name,
      customerPhone: orderData.customer?.phone,

      items: pricing.items.map((line) => ({
        id: line.productId,
        productId: line.productId,
        variationId: line.variationId,
        catalogObjectId: line.catalogObjectId,
        name: line.name,
        subtitle: line.subtitle,
        price: line.unitPrice, // dollars, server-derived
        priceCents: line.unitPriceCents,
        quantity: line.quantity,
        lineTotal: line.lineTotal,
        lineTotalCents: line.lineTotalCents,
        size: line.size,
        image: line.image,
        category: line.category,
        rewardPoints: line.rewardPoints,
        isPreorder: line.isPreorder,
        marketExclusive: line.marketExclusive,
        squareProductUrl: line.squareProductUrl,
      })),

      subtotal: pricing.subtotal,
      subtotalCents: pricing.subtotalCents,
      total: pricing.total,
      totalCents: pricing.totalCents,
      tax: pricing.tax,
      taxCents: pricing.taxCents,
      currency: pricing.currency,

      fulfillmentType: orderData.fulfillmentType,
      deliveryAddress: orderData.deliveryAddress,
      deliveryTimeSlot: orderData.deliveryTimeSlot,
      deliveryInstructions: orderData.deliveryInstructions,
      deliveryFee: pricing.deliveryFee,
      deliveryFeeCents: pricing.deliveryFeeCents,
      deliveryTip: isShippingFulfillment(orderData.fulfillmentType) ? 0 : pricing.tip,
      deliveryTipCents: isShippingFulfillment(orderData.fulfillmentType) ? 0 : pricing.tipCents,
      deliveryDistance: fulfillmentQuote?.distance ?? orderData.deliveryDistance ?? null,
      deliveryNearestLocation: fulfillmentQuote?.nearestLocationName ?? null,
      deliveryQuoteMessage: fulfillmentQuote?.message || orderData.deliveryQuoteMessage || null,
      pickup: storedFulfillment.type === 'pickup' ? storedFulfillment.pickup : null,
      pickupLocation: storedFulfillment.pickup?.locationId || null,
      pickupDate: storedFulfillment.pickup?.date || null,
      shippingAddress: orderData.shippingAddress,
      shippingMethod: orderData.shippingMethod,
      shippingService: fulfillmentQuote?.shippingService || null,
      fulfillment: storedFulfillment,

      // Canonical coupon field — payments/route.ts reads this exact path.
      appliedCoupon: pricing.appliedCoupon
        ? {
            code: pricing.appliedCoupon.code,
            type: pricing.appliedCoupon.type,
            value: pricing.appliedCoupon.value,
          }
        : null,
      couponDiscount: pricing.discount,
      couponDiscountCents: pricing.discountCents,
      lemonadePackDiscountCents: pricing.lemonadePackDiscountCents,
      lemonadePackCounts: pricing.lemonadePackCounts,

      status: 'pending',
      paymentStatus: 'pending',
      paymentMethod: 'square_link',
      squareOrderUrl: null,

      createdAt: timestamp,
      updatedAt: timestamp,
      confirmedAt: null,
      completedAt: null,

      // Reward points are CALCULATED here for display/UX but NOT awarded.
      // Awarding happens exactly once in /api/payments on confirmed payment
      // success (see lib/enhanced-rewards.js idempotency).
      rewardPointsEarned: pricing.rewardPointsEarned,

      source: orderData.source || 'website',
      deviceInfo: orderData.deviceInfo || {},
      version: 1,
    };

    const presentOrder = (order) => {
      // Mint a fresh short-lived guest credential on every safe replay.
      const accessToken = generateOrderAccessToken({
        orderId: order.id,
        customerEmail: order.customerEmail,
        ttlMs: ORDER_ACCESS_TOKEN_TTL_MS,
      });
      return {
        success: true,
        order: {
          id: order.id,
          orderNumber: `TOG-${order.id.slice(-8)}`,
          status: order.status,
          paymentStatus: order.paymentStatus,
          squareOrderId: order.squareOrderId || null,
          squareCustomerId: order.squareCustomerId || null,
          orderAccessToken: accessToken,
          orderAccessTokenExpiresAt: accessToken
            ? new Date(Date.now() + ORDER_ACCESS_TOKEN_TTL_MS).toISOString()
            : null,
          items: order.items,
          pricing: {
            subtotal: order.subtotal,
            deliveryFee: order.deliveryFee || 0,
            tip: order.deliveryTip || 0,
            discount: order.couponDiscount || 0,
            tax: order.tax || 0,
            total: order.total,
          },
          fulfillment: order.fulfillment || null,
          appliedCoupon: order.appliedCoupon,
        },
      };
    };

    const { db } = await connectToDatabase();
    const result = await createOrReuseCheckoutOrder({
      collection: db.collection('orders'),
      key: idempotencyKey,
      fingerprint: checkoutRequestFingerprint,
      create: async () => presentOrder(await createOrderAtomic(enhancedOrder)),
      existingResponse: presentOrder,
    });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
}

function dollarsToCents(v) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

function isDeliveryFulfillment(type) {
  return String(type || '').includes('delivery');
}

function isShippingFulfillment(type) {
  return String(type || '').includes('shipping');
}

function isPickupFulfillment(type) {
  const value = String(type || '').toLowerCase();
  return value.includes('pickup') || value === 'preorder';
}

function buildStoredFulfillment(orderData, quote) {
  if (isShippingFulfillment(orderData.fulfillmentType)) {
    return {
      type: 'shipping',
      address: orderData.shippingAddress || null,
      methodId: orderData.shippingMethod || null,
      service: quote?.shippingService || null,
      fee: quote?.fee ?? 0,
      message: quote?.message || null,
    };
  }

  if (isDeliveryFulfillment(orderData.fulfillmentType)) {
    return {
      type: 'delivery',
      address: orderData.deliveryAddress || null,
      window: orderData.deliveryTimeSlot || null,
      instructions: orderData.deliveryInstructions || null,
      fee: quote?.fee ?? 0,
      distance: quote?.distance ?? orderData.deliveryDistance ?? null,
      nearestLocationName: quote?.nearestLocationName || null,
      message: quote?.message || orderData.deliveryQuoteMessage || null,
    };
  }

  if (isPickupFulfillment(orderData.fulfillmentType)) {
    const pickup = orderData.pickup || {};
    return {
      type: 'pickup',
      pickup: {
        locationId: pickup.locationId || orderData.pickupLocation || null,
        date: pickup.date || orderData.pickupDate || orderData.orderTiming?.requestedDate || null,
        instructions: pickup.instructions || orderData.pickupInstructions || null,
      },
    };
  }

  return { type: orderData.fulfillmentType || 'pickup' };
}

function formatDeliveryAddress(address) {
  return [
    address?.street,
    address?.suite,
    address?.city,
    address?.state || 'GA',
    address?.zip,
  ]
    .filter(Boolean)
    .join(', ');
}

function orderError(message, status, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

async function quoteServerFulfillment(orderData, subtotalDollars) {
  if (isShippingFulfillment(orderData.fulfillmentType)) {
    const address = orderData.shippingAddress;
    if (!address?.street || !address?.city || !address?.state || !address?.zip) {
      throw orderError('Shipping address is required', 400, 'SHIPPING_ADDRESS_REQUIRED');
    }

    const method = shippingMethods().find((option) => option.id === orderData.shippingMethod);
    if (!method) {
      throw orderError('Shipping method is required', 400, 'SHIPPING_METHOD_REQUIRED');
    }

    return {
      feeCents: dollarsToCents(method.price),
      fee: method.price,
      shippingService: method.name,
      message: `${method.name} selected — estimated ${method.estimatedDays}.`,
    };
  }

  if (!isDeliveryFulfillment(orderData.fulfillmentType)) {
    return { feeCents: 0 };
  }

  const address = orderData.deliveryAddress;
  if (!address?.street || !address?.city || !address?.zip) {
    throw orderError('Delivery address is required', 400, 'DELIVERY_ADDRESS_REQUIRED');
  }

  let radius;
  try {
    radius = await checkDeliveryRadius(formatDeliveryAddress(address));
  } catch (err) {
    throw orderError(
      err?.message || 'Unable to verify delivery address',
      400,
      'DELIVERY_QUOTE_FAILED'
    );
  }

  if (!radius.eligible) {
    throw orderError(
      radius.message || 'Delivery is not available for this address',
      400,
      'DELIVERY_OUT_OF_RANGE'
    );
  }

  const feeDollars = calculateDistanceBasedDeliveryFee(radius.distance, subtotalDollars);
  return {
    feeCents: dollarsToCents(feeDollars),
    fee: feeDollars,
    distance: radius.distance,
    nearestLocationName: radius.nearestLocationName,
    message:
      feeDollars === 0
        ? `Free delivery — ${radius.distance} miles away.`
        : `Delivery is $${feeDollars.toFixed(2)} — ${radius.distance} miles away.`,
  };
}
