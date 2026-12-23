export const dynamic = 'force-dynamic';

import { nextProgress } from '@/lib/commerce/order-progress';
import { businessClock } from '@/lib/business-clock';
import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db-optimized';
import { PERMISSIONS } from '@/lib/security';
import { withAdminMiddleware, AuthenticatedRequest } from '@/lib/middleware/admin';
import { logger } from '@/lib/logger';

// ============================================================================
// GET - List orders with filtering
// ============================================================================

export const GET = withAdminMiddleware(
  async (request: AuthenticatedRequest) => {
    const { searchParams } = new URL(request.url);
    
    // Parse and validate query parameters
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '50', 10)));
    const status = searchParams.get('status')?.trim();
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const search = searchParams.get('search')?.trim();
    const fulfillmentType = searchParams.get('fulfillmentType')?.trim();
    const skip = (page - 1) * limit;
    
    try {
      const { db } = await connectToDatabase();
      
      // Build query
      const query: Record<string, unknown> = {};
      
      // Status filter with whitelist
      if (status) {
        const allowedStatuses = [
          'pending', 'payment_processing', 'confirmed', 'preparing', 'ready', 
          'delivered', 'picked_up', 'shipped', 'fulfilled', 'cancelled', 'refunded',
          // Legacy uppercase (backward compat)
          'CONFIRMED', 'COMPLETED', 'PENDING_PAYMENT'
        ];
        if (allowedStatuses.includes(status)) {
          query.status = status;
        }
      }
      
      // Fulfillment type filter
      if (fulfillmentType) {
        const allowedTypes = ['pickup', 'delivery', 'shipping'];
        if (allowedTypes.includes(fulfillmentType)) {
          query.fulfillmentType = fulfillmentType;
        }
      }
      
      // Date range filter
      if (startDate || endDate) {
        const dateQuery: { $gte?: string; $lte?: string } = {};
        if (startDate) {
          const parsedStart = new Date(startDate);
          if (!isNaN(parsedStart.getTime())) {
            dateQuery.$gte = parsedStart.toISOString();
          }
        }
        if (endDate) {
          const parsedEnd = new Date(endDate);
          if (!isNaN(parsedEnd.getTime())) {
            dateQuery.$lte = parsedEnd.toISOString();
          }
        }
        if (Object.keys(dateQuery).length > 0) {
          query.createdAt = dateQuery;
        }
      }
      
      // Search by order number or customer
      if (search) {
        const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.$or = [
          { orderNumber: { $regex: escapedSearch, $options: 'i' } },
          { customerName: { $regex: escapedSearch, $options: 'i' } },
          { customerEmail: { $regex: escapedSearch, $options: 'i' } },
        ];
      }
      
      // Get orders with pagination
      const [orders, total] = await Promise.all([
        db.collection('orders')
          .find(query)
          .sort({ createdAt: -1, _id: -1 })
          .skip(skip)
          .limit(limit)
          .toArray(),
        db.collection('orders').countDocuments(query),
      ]);
      
      // Sanitize orders for admin view
      const sanitizedOrders = orders.map((order: any) => ({
        _id: order._id?.toString(),
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        nextStatus:nextProgress(order),
        refundStatus:order.refundStatus||null,
        refundedAmount:order.refundedAmount??null,
        fulfillmentNeedsReview:order.fulfillmentNeedsReview===true,
        deliveryInfo:order.deliveryInfo||null,
        pickupInfo:order.pickupInfo||null,
        deliveryFee:order.deliveryFee??null,
        paymentStatus: order.paymentStatus,
        fulfillmentType: order.fulfillmentType,
        customerName: order.customerName || order.customer?.name || 'N/A',
        customerEmail: order.customerEmail || order.customer?.email || '',
        customerPhone: order.customerPhone || order.customer?.phone || '',
        total: order.total,
        items: order.items?.map((item: { name: string; quantity: number; price?:number;priceAtPurchase?:number;isPreorder?: boolean }) => ({
          name: item.name,
          price:item.priceAtPurchase??item.price??null,
          quantity: item.quantity,
          isPreorder: item.isPreorder || false,
        })),
        pickup: order.pickup || null,
        pickupDate: order.pickupDate || null,
        deliveryAddress: order.deliveryAddress || null,
        orderTiming: order.orderTiming || null,
        deliveryTimeSlot: order.deliveryTimeSlot || null,
        // Notification statuses
        emailSentAt: order.emailSentAt || null,
        emailFailedAt: order.emailFailedAt || null,
        emailError: order.emailError || null,
        staffNotifiedAt: order.staffNotifiedAt || null,
        staffNotificationStatus: order.staffNotificationStatus || null,
        staffNotificationError: order.staffNotificationError || null,
        // Queue status
        queuePosition: order.queuePosition || null,
        // Fulfillment notes
        fulfillmentNotes: order.fulfillmentNotes || order.notes || null,
        // Timestamps
        paidAt: order.paidAt || null,
        firstPaidAt: order.firstPaidAt || null,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        squareOrderId: order.squareOrderId,
      }));
      
      // Get summary stats
      const statsAgg = await db.collection('orders').aggregate([
        {
          $group: {
            _id: null,
            totalRevenue: { $sum: { $cond: [{ $and:[
              {$in:['$paymentStatus',['paid','COMPLETED']]},
              {$not:[{$in:['$status',['cancelled','canceled','refunded','REFUNDED','CANCELLED']]}]},
              {$not:['$refundStatus']},{$not:['$refundedAmount']},
            ]},'$total',0] } },
            totalOrders: { $sum: 1 },
            pendingOrders: {
              $sum: {
                $cond: [{ $in: ['$status', ['pending', 'confirmed', 'preparing']] }, 1, 0],
              },
            },
            todayOrders: {
              $sum: {
                $cond: [
                  { $gte: [{$convert:{input:'$createdAt',to:'date',onError:null,onNull:null}}, businessClock(new Date(),'day').start] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]).toArray();
      
      const stats = statsAgg[0] || {
        totalRevenue: 0,
        totalOrders: 0,
        pendingOrders: 0,
        todayOrders: 0,
      };
      
      return NextResponse.json({
        success: true,
        orders: sanitizedOrders,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
        stats: {
          totalRevenue: stats.totalRevenue,
          totalOrders: stats.totalOrders,
          pendingOrders: stats.pendingOrders,
          todayOrders: stats.todayOrders,
        },
      },{headers:{'Cache-Control':'private, no-store'}});
      
    } catch (error) {
      logger.error('ORDERS', 'Failed to fetch orders', error);
      return NextResponse.json(
        { success: false, error: 'Failed to fetch orders' },
        { status: 500 }
      );
    }
  },
  {
    permission: PERMISSIONS.ORDERS_VIEW,
    resource: 'orders',
    action: 'list',
  }
);

// ============================================================================
// Only one forward step on a specific paid local order.
export const PATCH=withAdminMiddleware(async request=>{
  const fail=(error:string,status=409)=>NextResponse.json({success:false,error},{status});
  const input=await request.json().catch(()=>null);
  if(!Array.isArray(input?.orderIds)||input.orderIds.length!==1||typeof input.orderIds[0]!=='string'||
     !input.orderIds[0]||input.orderIds[0].length>160||typeof input.expectedStatus!=='string'||
     typeof input.status!=='string')return fail('Choose one current order and its next step.',400);
  try{
    const {db}=await connectToDatabase();
    const orders=db.collection('orders');
    const rows=await orders.find({id:input.orderIds[0]}).limit(2).toArray();
    if(rows.length!==1)return fail('Order identifier unavailable or ambiguous.');
    const current=rows[0];
    if(current.status!==input.expectedStatus||nextProgress(current)!==input.status)
      return fail('Order changed or requires payment and fulfillment review.');
    const now=new Date();
    const result=await orders.updateOne({
      _id:current._id,id:current.id,status:current.status,updatedAt:current.updatedAt??null,
      squarePaymentId:current.squarePaymentId,paymentStatus:current.paymentStatus,
      fulfillmentNeedsReview:{$ne:true},source:{$ne:'square_sync'},fulfillmentType:current.fulfillmentType,
      deliveryAddress:current.deliveryAddress??null,pickup:current.pickup??null,pickupDate:current.pickupDate??null,
      refundStatus:current.refundStatus??null,refundedAmount:current.refundedAmount??null,
    },{$set:{status:input.status,updatedAt:now},$push:{fulfillmentHistory:{
      from:current.status,to:input.status,at:now,actor:request.admin.id,
    }}});
    if(result.modifiedCount!==1)return fail('Order changed. Refresh and review it again.');
    return NextResponse.json({success:true,status:input.status,modifiedCount:1});
  }catch{return fail('Order update could not be verified.',503);}
},{permission:PERMISSIONS.ORDERS_UPDATE_STATUS,resource:'orders',action:'update_status'});
