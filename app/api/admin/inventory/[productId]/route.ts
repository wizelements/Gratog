export const dynamic = 'force-dynamic';

/**
 * Hardened Inventory Admin API
 * 
 * Security: Atomic operations, RBAC, input validation, CSRF, rate limiting, audit logging
 */

import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db-optimized';
import { PERMISSIONS } from '@/lib/security';
import { withAdminMiddlewareWithContext, AuthenticatedRequest } from '@/lib/middleware/admin';
import { InventoryAdjustmentSchema, validateBody } from '@/lib/validation';
import { logger } from '@/lib/logger';
import { openTursoPreview, tursoPreviewSelected } from '@/lib/checkout/turso-preview-runtime.mjs';
import { getTursoInventory, adjustTursoInventory } from '@/lib/inventory/turso-inventory.mjs';

import { BalanceConflict, recordMerchantWrite } from '@/lib/inventory/merchant-write';

async function writeBalance(request: AuthenticatedRequest, productId: string, first: boolean, value: number, reason: string) {
  if (tursoPreviewSelected() || request.headers.get('X-Inventory-Provider') !== 'mongodb') {
    return NextResponse.json({ success: false, error: 'Inventory provider changed or physical verification unavailable.' }, { status: 409 });
  }
  const { db, client } = await connectToDatabase();
  try {
    const result = await recordMerchantWrite(db, client, {
      key: request.headers.get('Idempotency-Key'), revision: request.headers.get('X-Inventory-Revision'),
      actor: request.admin.email, productId, first, value, reason,
    });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof BalanceConflict) return NextResponse.json({ success: false, error: error.message }, { status: 409 });
    throw error;
  }
}

/**
 * GET /api/admin/inventory/[productId]
 * Get inventory details for a specific product
 */
export const GET = withAdminMiddlewareWithContext(
  async (_request: AuthenticatedRequest, context: { params: Promise<Record<string, string>> }) => {
    const params = await context.params;
    const productId = params.productId;
    
    try {
      // Validate productId format
      if (!productId || typeof productId !== 'string' || productId.length < 1) {
        return NextResponse.json(
          { success: false, error: 'Invalid product ID' },
          { status: 400 }
        );
      }
      
      if (tursoPreviewSelected()) {
        const inventory = await getTursoInventory(await openTursoPreview(), productId);
        if (!inventory) return NextResponse.json({ success: false, error: 'Inventory not found for this product' }, { status: 404 });
        return NextResponse.json({ success: true, inventory }, { headers: { 'Cache-Control': 'no-store' } });
      }
      const { db } = await connectToDatabase();
      
      // Get inventory with product info
      const inventory = await db.collection('inventory').findOne({ productId });
      
      if (!inventory) {
        return NextResponse.json(
          { success: false, error: 'Inventory not found for this product' },
          { status: 404 }
        );
      }
      
      // Get product details
      const product = await db.collection('unified_products').findOne(
        { id: productId },
        { projection: { name: 1, id: 1, images: 1 } }
      );
      
      return NextResponse.json({
        success: true,
        inventory: {
          ...inventory,
          productName: product?.name || 'Unknown Product',
          productImage: product?.images?.[0] || null,
        },
      });
      
    } catch (error) {
      logger.error('INVENTORY', 'Failed to fetch inventory', { productId, error });
      return NextResponse.json(
        { success: false, error: 'Failed to fetch inventory' },
        { status: 500 }
      );
    }
  },
  {
    permission: PERMISSIONS.INVENTORY_VIEW,
    resource: 'inventory',
    action: 'view',
  }
);

/**
 * PATCH /api/admin/inventory/[productId]
 * Adjust inventory stock level
 * 
 * Turso uses an immediate transaction, expected version and durable retry key.
 */
export const PATCH = withAdminMiddlewareWithContext(
  async (request: AuthenticatedRequest, context: { params: Promise<Record<string, string>> }) => {
    const params = await context.params;
    const productId = params.productId;
    const admin = request.admin;
    
    try {
      // Validate productId
      if (!productId || typeof productId !== 'string' || productId.length < 1) {
        return NextResponse.json(
          { success: false, error: 'Invalid product ID' },
          { status: 400 }
        );
      }
      
      // Parse and validate body
      const body = await request.json();
      const validation = validateBody(body, InventoryAdjustmentSchema);
      
      if (!validation.success) {
        return NextResponse.json(
          { success: false, error: (validation as { success: false; error: string }).error },
          { status: 400 }
        );
      }
      
      const { adjustment, reason } = validation.data;
      
      // Prevent zero adjustments
      if (adjustment === 0) {
        return NextResponse.json(
          { success: false, error: 'Adjustment must be non-zero' },
          { status: 400 }
        );
      }
      
      if (tursoPreviewSelected()) {
        if (request.headers.get('X-Inventory-Provider') !== 'turso') {
          return NextResponse.json({ success: false, error: 'Reload the current provider balance.' }, { status: 409 });
        }
        const result = await adjustTursoInventory(await openTursoPreview(), {
          productId, adjustment, reason: reason || 'Manual adjustment',
          actorId: admin.id, claim: admin, expectedVersion: validation.data.expectedVersion,
          requestKey: request.headers.get('Idempotency-Key'),
        });
        return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
      }
      return await writeBalance(request, productId, false, adjustment, reason || 'Manual adjustment');
    } catch (error: any) {
      logger.error('INVENTORY', 'Failed to adjust inventory', { productId, error });
      return NextResponse.json(
        { success: false, error: error?.code || 'Failed to adjust inventory' },
        { status: tursoPreviewSelected() ? (error?.status || 503) : 500 }
      );
    }
  },
  {
    permission: PERMISSIONS.INVENTORY_ADJUST,
    resource: 'inventory',
    action: 'adjust',
    rateLimit: { maxRequests: 30, windowSeconds: 60 },
  }
);

/**
 * PUT /api/admin/inventory/[productId]
 * An authorized merchant can establish the FIRST physical count without
 * inheriting old seed/demo defaults. This is an absolute, audited count,
 * not an unverified increment.
 */
export const PUT = withAdminMiddlewareWithContext(
  async (request: AuthenticatedRequest, context: { params: Promise<Record<string, string>> }) => {
    const { productId } = await context.params;
    if (!productId || typeof productId !== 'string' || productId.length > 128) {
      return NextResponse.json({ success: false, error: 'Invalid product ID' }, { status: 400 });
    }
    try {
      const body = await request.json();
      const newStock = body?.currentStock;
      const reason = body?.reason;
      if (!Number.isSafeInteger(newStock) || newStock < 0 || newStock > 1000000 ||
          typeof reason !== 'string' || reason.trim().length < 8 || reason.length > 500) {
        return NextResponse.json({
          success: false,
          error: 'Enter an absolute nonnegative inventory count and an audit reason (8–500 characters).',
        }, { status: 400 });
      }
      return await writeBalance(request, productId, true, newStock, reason.trim());
    } catch (error) {
      logger.error('INVENTORY', 'Failed to verify absolute merchant inventory', { productId, error });
      return NextResponse.json({ success: false, error: 'Inventory verification failed' },
        { status: 500 });
    }
  },
  {
    permission: PERMISSIONS.INVENTORY_ADJUST,
    resource: 'inventory',
    action: 'verify_count',
    rateLimit: { maxRequests: 20, windowSeconds: 60 },
  }
);
