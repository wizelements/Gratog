import { readWeeklyState } from '@/lib/menus/weekly-policy';
import { applyWeeklyPolicy } from '@/lib/menus/weekly-catalog';
import { logger } from '@/lib/logger';
import { applyMerchantPrice } from '@/lib/merchant-pricing';
import {tursoPreviewSelected,getTursoPreviewStorefrontSnapshot} from '@/lib/checkout/turso-preview-runtime.mjs';
import { connectToDatabase } from '@/lib/db-optimized';
import { getUnifiedProducts } from '@/lib/product-sync-engine';
import { getCategoriesWithCounts } from '@/lib/ingredient-taxonomy';
import { getDemoProducts } from '@/lib/demo-products';
import { enhanceProductCatalog } from '@/lib/product-enhancements';
import { applyInventorySnapshot } from '@/lib/custom-inventory';
import { enrichProductWithHealthBenefits } from '@/lib/health-benefits';
import { validateStorefrontProducts } from '@/lib/storefront-integrity';
import { prepareLiveStorefrontProducts } from '@/lib/storefront-catalog-eligibility';
import {
  getCuratedStorefrontProducts,
  normalizeProductKey,
} from '@/data/products';

function shouldUseDemoFallback() {
  return process.env.NODE_ENV !== 'production' || process.env.ALLOW_DEMO_STOREFRONT_FALLBACK === 'true';
}

function buildEmptyCatalogSnapshot(source, message, integrityReports = []) {
  return {
    products: [],
    categories: [],
    totalCount: 0,
    source,
    isFallback: false,
    message,
    integrityReports
  };
}

function withCartCompatibleIdentifiers(products) {
  return products.map(product => {
    const resolvedVariationId =
      product.squareData?.variationId ||
      product.variations?.[0]?.id ||
      null;

    if (!resolvedVariationId) {
      logger.warn('Storefront', 'Product missing variation ID — will be treated as ad-hoc at checkout', {
        productId: product.id,
        productName: product.name,
        hasSquareData: !!product.squareData,
        variationCount: product.variations?.length ?? 0,
      });
    }

    return {
      ...product,
      variationId: resolvedVariationId,
      catalogObjectId: resolvedVariationId,
      checkoutReady: Boolean(resolvedVariationId),
      checkoutUnavailableReason: resolvedVariationId
        ? undefined
        : 'This item is visible in the catalog but is missing a checkout variation. Please ask at the market.',
    };
  });
}

function mergeCuratedMarketCatalog(products, { alreadyPrepared = false } = {}) {
  const curatedProducts = getCuratedStorefrontProducts();
  const liveProducts = alreadyPrepared ? products : prepareLiveStorefrontProducts(products);

  const liveKeys = new Set(
    liveProducts.flatMap((product) => [product.id, product.slug, product.name, product.curatedProductId]
      .map(normalizeProductKey)
      .filter(Boolean))
  );

  const missingCuratedProducts = curatedProducts.filter((product) => {
    const keys = [product.id, product.slug, product.name].map(normalizeProductKey).filter(Boolean);
    return !keys.some((key) => liveKeys.has(key));
  }).map((product) => ({
    // These items came from a merchant-curated display menu, not from a
    // sellable Square variation AND verified physical stock ledger.
    ...product,
    inStock: false,
    stock: null,
    currentStock: null,
    checkoutReady: false,
    purchaseStatus: 'unknown',
    availability: 'unknown',
    checkoutUnavailableReason:
      'Stock has not been verified for online checkout. Request the next batch or check pickup availability.',
  }));

  return [...liveProducts, ...missingCuratedProducts].map(applyMerchantPrice);
}

function buildCuratedCatalogSnapshot(source, message) {
  // A curated menu is not verified inventory. Never publish InStock metadata
  // or online checkout readiness when the authoritative catalog/stock is absent.
  const products = mergeCuratedMarketCatalog([]).map(product => enrichProductWithHealthBenefits({
    ...product,
    inStock: false,
    stock: null,
    currentStock: null,
    checkoutReady: false,
    purchaseStatus: 'unknown',
    availability: 'unknown',
    checkoutUnavailableReason:
      'Stock has not been verified for online checkout. Request the next batch or check pickup availability.',
  }));

  return {
    products,
    categories: getCategoriesWithCounts(products),
    totalCount: products.length,
    source,
    isFallback: true,
    message,
    integrityReports: []
  };
}

// Rate-limit repeated per-request quarantine diagnostics without weakening
// product validation or hiding actionable data quality reasons.
let lastQuarantineSignature = '';
let lastQuarantineLoggedAt = 0;

export async function getStorefrontCatalogSnapshot(filters = {}) {
  const snapshot = await getCatalogBeforeWeeklySelection(filters);
  if (tursoPreviewSelected() || snapshot.source !== 'unified_storefront') return snapshot;
  try {
    const { db } = await connectToDatabase();
    const state = await readWeeklyState(db);
    return { ...snapshot, products: await applyWeeklyPolicy(db, state, snapshot.products) };
  } catch {
    return buildEmptyCatalogSnapshot('menu_unavailable', 'Please reload the current weekly menu.');
  }
}

// The admin editor needs the underlying eligible items to restore a past
// selection. Only the public wrapper above may be used for sales.
export async function getCatalogBeforeWeeklySelection(filters = {}) {
  // One isolated read authority in the Turso checkout Preview.
  // Missing Preview credentials must never prevent a static homepage build,
  // nor silently fall back to Mongo/production inventory or demo sellability.
  if (tursoPreviewSelected()) {
    try {
      return await getTursoPreviewStorefrontSnapshot(filters);
    } catch (error) {
      logger.warn('Storefront', 'Isolated Turso Preview catalog unavailable', {
        failureType: error instanceof Error ? error.name : 'UnknownError',
      });
      return buildEmptyCatalogSnapshot(
        'turso-preview-unavailable',
        'Online checkout inventory is temporarily unavailable in this Preview.'
      );
    }
  }
  try {
    const unifiedProducts = await getUnifiedProducts(filters);

    if (Array.isArray(unifiedProducts) && unifiedProducts.length > 0) {
      // Match approved merchant details before validation: Square sync rows
      // can omit recipe copy even when the product is genuinely known.
      // Unknown and incomplete merchandise remains ineligible.
      let inventoryAwareProducts = prepareLiveStorefrontProducts(
        withCartCompatibleIdentifiers(unifiedProducts)
      );

      try {
        const { db } = await connectToDatabase();
        inventoryAwareProducts = await applyInventorySnapshot(db, inventoryAwareProducts);
      } catch (inventoryError) {
        // Failed inventory read is NOT permission to sell. Catalogue metadata
        // may still be displayed, but every checkout must fail closed.
        logger.warn('Storefront', 'Failed to apply inventory snapshot for storefront bootstrap', {
          error: inventoryError instanceof Error ? inventoryError.message : String(inventoryError)
        });
        // Fail closed: a Square catalog record is not proof of available stock.
        // The payment API also requires a readable first-party stock ledger.
        inventoryAwareProducts = inventoryAwareProducts.map((product) => ({
          ...product,
          checkoutReady: false,
          inStock: false,
          stock: null,
          currentStock: null,
          purchaseStatus: 'unknown',
          availability: 'unknown',
          checkoutUnavailableReason: 'Live inventory cannot be verified. Please request availability before ordering.',
        }));
      }

      const integrity = validateStorefrontProducts(inventoryAwareProducts);
      if (integrity.invalidReports.length > 0) {
        const signature = integrity.invalidReports
          .map(report => [report.productId, ...report.errors].join(':'))
          .sort()
          .join('|');
        const now = Date.now();
        if (signature !== lastQuarantineSignature || now - lastQuarantineLoggedAt >= 60 * 60 * 1000) {
          logger.warn('Storefront', 'Quarantined incomplete source catalog records', {
            invalidCount: integrity.invalidReports.length,
            reports: integrity.invalidReports.map(report => ({
              productId: report.productId,
              reasons: report.errors
            }))
          });
          lastQuarantineSignature = signature;
          lastQuarantineLoggedAt = now;
        }
      }

      const enrichedProducts = integrity.validProducts.map(enrichProductWithHealthBenefits);
      const enhancedProducts = mergeCuratedMarketCatalog(enhanceProductCatalog(enrichedProducts), { alreadyPrepared: true });

      if (enhancedProducts.length === 0) {
        return buildEmptyCatalogSnapshot(
          'unified_storefront_empty_after_validation',
          'Catalog data failed storefront integrity validation.',
          integrity.invalidReports
        );
      }

      return {
        products: enhancedProducts,
        categories: getCategoriesWithCounts(enhancedProducts),
        totalCount: enhancedProducts.length,
        source: 'unified_storefront',
        isFallback: false,
        integrityReports: integrity.invalidReports
      };
    }

    return buildCuratedCatalogSnapshot(
      'curated_weekly_market_empty_unified',
      'Using curated weekly market product source while Square catalog has no publishable storefront products.'
    );
  } catch (error) {
    logger.warn('Storefront', 'Failed to load storefront catalog snapshot', {
      error: error instanceof Error ? error.message : String(error)
    });

    if (!shouldUseDemoFallback()) {
      return buildCuratedCatalogSnapshot(
        'curated_weekly_market_storefront_error',
        'Using curated weekly market product source while live storefront catalog is temporarily unavailable.'
      );
    }
  }

  logger.warn('Storefront', 'Using demo fallback products (non-production mode)', {
    filters,
    nodeEnv: process.env.NODE_ENV
  });

  const demoProducts = mergeCuratedMarketCatalog(
    enhanceProductCatalog(getDemoProducts(filters).map(enrichProductWithHealthBenefits))
  );

  return {
    products: demoProducts,
    categories: getCategoriesWithCounts(demoProducts),
    totalCount: demoProducts.length,
    source: 'demo_fallback',
    isFallback: true
  };
}
