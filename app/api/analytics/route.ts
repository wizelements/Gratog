export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db-optimized';
import { withAdminMiddleware } from '@/lib/middleware/admin';
import { PERMISSIONS } from '@/lib/security';
import { businessClock } from '@/lib/business-clock';
import MarketOrder from '@/models/MarketOrder';
import { EVENT_TYPES, trackEvent } from '@/lib/unified-analytics';

export const runtime = 'nodejs';

const CLIENT_EVENT_MAP: Record<string, string> = {
  product_view: EVENT_TYPES.PRODUCT_VIEW,
  product_add_to_cart: EVENT_TYPES.PRODUCT_ADD_TO_CART,
  product_lead_capture_shown: 'product_lead_capture_shown',
  product_preorder_click: 'product_preorder_click',
  search_query: EVENT_TYPES.SEARCH_QUERY,
  search_suggestion_selected: EVENT_TYPES.SEARCH_QUERY,
  category_view: EVENT_TYPES.CATEGORY_VIEW,
  ingredient_filter: EVENT_TYPES.INGREDIENT_FILTER,
  lead_form_view: 'lead_form_view',
  lead_captured: 'lead_captured',
  lead_capture_submitted: 'lead_capture_submitted',
  lead_capture_failed: 'lead_capture_failed',
  home_preorder_click: 'home_preorder_click',
  catalog_preorder_click: 'catalog_preorder_click',
  market_preorder_click: 'market_preorder_click',
  preorder_view: 'preorder_view',
  preorder_started: 'preorder_started',
  preorder_market_selected: 'preorder_market_selected',
  preorder_item_added: 'preorder_item_added',
  preorder_item_removed: 'preorder_item_removed',
  preorder_checkout_viewed: 'preorder_checkout_viewed',
  preorder_submitted: 'preorder_submitted',
  preorder_failed: 'preorder_failed',
  preorder_minimum_error: 'preorder_minimum_error',
  preorder_status_viewed: 'preorder_status_viewed',
  weeklymenu_view: 'weeklymenu_view',
  weeklymenu_preorder_click: 'weeklymenu_preorder_click',
  weeklymenu_lead_submit: 'weeklymenu_lead_submit',
  bundle_suggestion_view: 'bundle_suggestion_view',
  bundle_suggestion_click: 'bundle_suggestion_click',
  delivery_toggle: 'delivery_toggle',
  delivery_quote: 'delivery_quote',
  gratitude_box_view: 'gratitude_box_view',
  gratitude_box_submit: 'gratitude_box_submit',
  winback_send: 'winback_send',
  weekly_warm_send: 'weekly_warm_send',
  checkout_started: EVENT_TYPES.CHECKOUT_START,
  checkout_start: EVENT_TYPES.CHECKOUT_START,
  checkout_stage_change: 'checkout_stage_change',
  checkout_proceed_to_payment: 'checkout_proceed_to_payment',
  checkout_validation_failed: 'checkout_validation_failed',
  checkout_fulfillment_incomplete: 'checkout_fulfillment_incomplete',
  checkout_abandoned: EVENT_TYPES.CHECKOUT_ABANDON,
  fulfillment_type_selected: 'fulfillment_type_selected',
  contact_completed: 'contact_completed',
  queue_joined: 'queue_joined',
  queue_join_failed: 'queue_join_failed',
  order_created: EVENT_TYPES.CHECKOUT_START,
  order_creation_failed: 'order_creation_failed',
  payment_initiated: EVENT_TYPES.PAYMENT_INITIATED,
  payment_completed: EVENT_TYPES.PAYMENT_SUCCESS,
  payment_failed: EVENT_TYPES.PAYMENT_FAILED,
  payment_success: EVENT_TYPES.PAYMENT_SUCCESS,
  payment_error: EVENT_TYPES.PAYMENT_FAILED,
  payment_form_loaded: 'payment_form_loaded',
  payment_tokenize_failed: 'payment_tokenize_failed',
  checkout_payment_start: 'checkout_payment_start',
  checkout_payment_sdk_load_success: 'checkout_payment_sdk_load_success',
  checkout_payment_sdk_load_timeout: 'checkout_payment_sdk_load_timeout',
  checkout_square_init_success: 'checkout_square_init_success',
  checkout_square_init_timeout: 'checkout_square_init_timeout',
  checkout_payment_mount_success: 'checkout_payment_mount_success',
  checkout_payment_mount_timeout: 'checkout_payment_mount_timeout',
  checkout_payment_ready: 'checkout_payment_ready',
  checkout_payment_processing: 'checkout_payment_processing',
  checkout_payment_success: 'checkout_payment_success',
  checkout_payment_loading_sdk_fail: 'checkout_payment_loading_sdk_fail',
  checkout_payment_initializing_fail: 'checkout_payment_initializing_fail',
  checkout_payment_mounting_fail: 'checkout_payment_mounting_fail',
  checkout_payment_processing_fail: 'checkout_payment_processing_fail',
  field_completion_time: 'field_completion_time',
};

function sanitizeMetricKey(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[.$]/g, ' ')
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64) || 'unknown';
}

function sanitizeAnalyticsData(eventType: string, properties: Record<string, any>) {
  const data: Record<string, any> = {};
  const allowedKeys = [
    'productId',
    'productName',
    'category',
    'query',
    'resultsCount',
    'ingredient',
    'fulfillmentType',
    'type',
    'marketId',
    'marketName',
    'orderId',
    'orderNumber',
    'waitlistNumber',
    'total',
    'amount',
    'subtotal',
    'cartTotal',
    'remaining',
    'itemCount',
    'quantity',
    'price',
    'zip',
    'zone',
    'fee',
    'freeDelivery',
    'field',
    'time_ms',
    'error',
    'code',
    'source',
    'path',
    'intent',
    'stage',
    'step',
    'reason',
    'form',
    'route',
    'href',
    'bundleId',
    'frequency',
    'utmSource',
    'utmCampaign',
    'recipientCount',
    'dryRun',
    'status',
  ];

  for (const key of allowedKeys) {
    if (properties[key] !== undefined && properties[key] !== null) {
      data[key] = typeof properties[key] === 'string' ? properties[key].slice(0, 200) : properties[key];
    }
  }

  if (eventType === EVENT_TYPES.SEARCH_QUERY) {
    data.query = sanitizeMetricKey(data.query || properties.search || properties.term);
  }

  if (eventType === EVENT_TYPES.CATEGORY_VIEW) {
    data.category = sanitizeMetricKey(data.category);
  }

  if (eventType === EVENT_TYPES.INGREDIENT_FILTER) {
    data.ingredient = sanitizeMetricKey(data.ingredient);
  }

  return data;
}

/**
 * GET /api/analytics?period=today|week|month&marketId=xxx
 * Returns analytics data for the dashboard
 */
export const GET = withAdminMiddleware(async (request) => {
  try {
    const params = new URL(request.url).searchParams;
    const period = params.get('period') || 'today';
    const marketId = params.get('marketId') || 'all';
    if (!['today', 'week', 'month'].includes(period) || marketId.length > 80) {
      return NextResponse.json({ error: 'Invalid reporting period or market' }, { status: 400 });
    }
    await connectToDatabase();
    const now = new Date();
    const { start, yesterday, hour } = businessClock(now, period);
    // Gross paid order totals. This collection cannot verify settlement or partial refunds.
    const query: Record<string, unknown> = {
      createdAt: { $gte: start, $lte: now },
      paymentStatus: 'PAID',
      status: { $nin: ['CANCELLED', 'REFUNDED'] },
    };
    if (marketId !== 'all') {
      query.marketId = marketId;
    }

    // Fetch orders
    const orders = await MarketOrder.find(query);

    // Calculate metrics
    const revenue = orders
      .filter(o => o.paymentStatus === 'PAID')
      .reduce((sum, o) => sum + o.total, 0);

    const onlineRevenue = orders
      .filter(o => o.paymentMethod === 'SQUARE_ONLINE' && o.paymentStatus === 'PAID')
      .reduce((sum, o) => sum + o.total, 0);

    const cashRevenue = orders
      .filter(o => o.paymentMethod === 'CASH' && o.paymentStatus === 'PAID')
      .reduce((sum, o) => sum + o.total, 0);

    const uniquePhones = new Set(orders.map(o => o.customerPhone).filter(Boolean));
    
    // Top items
    const itemSales: Record<string, { name: string; count: number; revenue: number }> = Object.create(null);
    orders.forEach(order => {
      order.items.forEach((item: any) => {
        if (!itemSales[item.productId]) {
          itemSales[item.productId] = { name: item.name, count: 0, revenue: 0 };
        }
        itemSales[item.productId].count += item.quantity;
        itemSales[item.productId].revenue += item.subtotal;
      });
    });

    const topItems = Object.values(itemSales)
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    // Hourly data (for today only)
    const hourlyData: Array<{ hour: number; orders: number; revenue: number }> = [];
    if (period === 'today') {
      for (let h = 0; h < 24; h++) {
        const hourOrders = orders.filter(o => {
          const orderHour = hour(new Date(o.createdAt));
          return orderHour === h;
        });
        hourlyData.push({
          hour: h,
          orders: hourOrders.length,
          revenue: hourOrders.reduce((sum, o) => sum + o.total, 0),
        });
      }
    }

    // Daily comparison (yesterday vs today)
    let dailyComparison = 0;
    if (period === 'today') {
      const yesterdayQuery = { ...query, createdAt: { $gte: yesterday, $lt: start } };
      const yesterdayOrders = await MarketOrder.find(yesterdayQuery);
      const yesterdayRevenue = yesterdayOrders.reduce((sum, o) => sum + o.total, 0);
      
      if (yesterdayRevenue > 0) {
        dailyComparison = Math.round(((revenue - yesterdayRevenue) / yesterdayRevenue) * 100);
      }
    }

    return NextResponse.json({
      revenue,
      orders: orders.length,
      customers: uniquePhones.size,
      avgOrderValue: orders.length > 0 ? revenue / orders.length : 0,
      onlineRevenue,
      cashRevenue,
      topItems,
      hourlyData,
      dailyComparison,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Market report unavailable');
    return NextResponse.json(
      { error: 'Failed to fetch analytics' },
      { status: 500 }
    );
  }
}, {
  permission: PERMISSIONS.ANALYTICS_VIEW,
  resource: 'analytics',
  action: 'view',
});

/**
 * POST /api/analytics
 * Public, best-effort storefront telemetry for search, product, and checkout funnels.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const rawEvent = String(body.event || body.type || '').trim();
    const eventType = CLIENT_EVENT_MAP[rawEvent] || (/^checkout_payment_[a-z0-9_-]+_fail$/i.test(rawEvent) ? rawEvent : undefined);

    if (!eventType) {
      return NextResponse.json({ success: false, error: 'Unsupported analytics event' }, { status: 400 });
    }

    const properties = body.properties && typeof body.properties === 'object' ? { ...body.properties } : {};
    for (const key of ['source', 'path', 'intent', 'marketId', 'orderId', 'total', 'amount']) {
      if (body[key] !== undefined && properties[key] === undefined) {
        properties[key] = body[key];
      }
    }
    const data = sanitizeAnalyticsData(eventType, properties);
    const forwardedFor = request.headers.get('x-forwarded-for') || '';

    await trackEvent(eventType, data, {
      source: 'storefront',
      userAgent: request.headers.get('user-agent') || 'unknown',
      ip: forwardedFor.split(',')[0]?.trim() || 'unknown',
      path: request.headers.get('referer') || '',
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Analytics track error:', error);
    return NextResponse.json({ success: true, dropped: true });
  }
}
