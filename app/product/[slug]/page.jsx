import { weeklyDetail } from '@/lib/menus/weekly-read';
import { counterDrinks } from '@/lib/tasting-counter.mjs';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { connectToDatabase } from '@/lib/db-optimized';
import { UNIFIED_PRODUCTS_COLLECTION } from '@/lib/product-sync-engine';
import ProductDetailClient from './ProductDetailClient';
import {tursoPreviewSelected,getTursoPreviewStorefrontSnapshot} from '@/lib/checkout/turso-preview-runtime.mjs';
import {
  getProductBySlugOrId,
  mergeWithCuratedProduct,
  toStorefrontProduct,
} from '@/data/products';

function buildSlugFilter(slug) {
  // Exact indexed lookups avoid interpreting user-provided slugs as regexes.
  return { $or: [{ slug: String(slug) }, { id: String(slug) }] };
}

function isArchivedProduct(product) {
  return Boolean(
    product?.squareIsArchived === true ||
    product?.isArchived === true ||
    product?.is_archived === true ||
    String(product?.seoTitle || '').trim().toLowerCase() === 'archived product'
  );
}

async function findProductBySlug(db, slug) {
  const filter = buildSlugFilter(slug);
  // Try unified_products first (where catalog sync writes), then fall back to products
  let product = await db.collection(UNIFIED_PRODUCTS_COLLECTION).findOne(filter);
  if (!product) {
    product = await db.collection('products').findOne(filter);
  }
  return product;
}

async function loadSelectedProduct(slug) {
  if (tursoPreviewSelected()) {
    const snapshot=await getTursoPreviewStorefrontSnapshot();
    const matches=snapshot.products.filter(product=>product.slug===slug||product.id===slug);
    if(matches.length>1&&new Set(matches.map(product=>product.id)).size>1)throw Error('TURSO_PRODUCT_REFERENCE_AMBIGUOUS');
    return matches[0]||null;
  }
  const weekly = await weeklyDetail(slug);
  if (weekly !== undefined) return weekly;
  const {db}=await connectToDatabase();
  const curatedProduct=getProductBySlugOrId(slug);
  return await findProductBySlug(db,slug)||(curatedProduct?toStorefrontProduct(curatedProduct):null);
}

const PRODUCT_COPY_FALLBACK = 'Small-batch sea moss gel made with simple ingredients and market pickup options.';
const STORAGE_COPY_FALLBACK = 'Keep refrigerated. Use a clean spoon each time and follow the freshness window on the label.';

const PRODUCT_CLAIM_PATTERNS = [
  /\b92\s+(?:essential\s+)?minerals?\b/i,
  /\b(?:cure|treat|prevent|heal)\b/i,
  /\b(?:arthritis|diabetes|cancer|blood pressure|thyroid disease)\b/i,
];

function safeProductCopy(value, fallback = PRODUCT_COPY_FALLBACK) {
  if (typeof value !== 'string') return fallback;

  const copy = value.trim();
  if (!copy) return fallback;

  return PRODUCT_CLAIM_PATTERNS.some((pattern) => pattern.test(copy)) ? fallback : copy;
}

function serializeVariation(variation) {
  const price = variation.price ?? (typeof variation.priceCents === 'number' ? variation.priceCents / 100 : undefined);

  return {
    id: variation.id || variation.variationId || variation.catalogObjectId,
    name: variation.name || variation.label || variation.size || 'Default',
    price,
    priceCents: variation.priceCents,
    sku: variation.sku,
    stock: variation.stock,
  };
}

function serializeIngredient(ingredient) {
  if (typeof ingredient === 'string') {
    return { name: ingredient };
  }

  return {
    name: ingredient.name,
    icon: ingredient.icon,
    source: safeProductCopy(ingredient.source, ''),
    notes: safeProductCopy(ingredient.notes, ''),
    description: safeProductCopy(ingredient.description, ''),
  };
}

function serializeProductForClient(sourceProduct) {
  const product = mergeWithCuratedProduct(sourceProduct);
  const images = Array.isArray(product.images) ? product.images.filter(Boolean) : [];
  const variations = Array.isArray(product.variations) ? product.variations.map(serializeVariation) : [];
  const ingredients = Array.isArray(product.ingredients)
    ? product.ingredients.map(serializeIngredient).filter((ingredient) => ingredient.name)
    : [];
  const productId = product.id || product._id?.toString() || product.slug;
  const price = product.price ?? (typeof product.priceCents === 'number' ? product.priceCents / 100 : undefined);

  return {
    _id: product._id?.toString(),
    id: productId,
    slug: product.slug || productId,
    name: product.name,
    category: product.category,
    categoryLabel: product.categoryLabel,
    displayCategory: product.displayCategory,
    intelligentCategory: product.intelligentCategory,
    categoryData: product.categoryData,
    description: safeProductCopy(product.shortDescription || product.description),
    shortDescription: safeProductCopy(product.shortDescription, ''),
    fullDescription: safeProductCopy(product.fullDescription || product.productStory || product.story || product.description, ''),
    productStory: safeProductCopy(product.productStory || product.story, ''),
    story: safeProductCopy(product.story, ''),
    howToUse: safeProductCopy(product.howToUse || product.usageInstructions, ''),
    usageInstructions: safeProductCopy(product.usageInstructions, ''),
    intendedUse: safeProductCopy(product.intendedUse, ''),
    customerQuote: safeProductCopy(product.customerQuote || product.testimonial, ''),
    testimonial: safeProductCopy(product.testimonial, ''),
    flavorNotes: safeProductCopy(product.flavorNotes || product.tastingNotes || product.flavorProfile || product.shortDescription || product.description),
    tastingNotes: safeProductCopy(product.tastingNotes, ''),
    flavorProfile: safeProductCopy(product.flavorProfile, ''),
    storageInstructions: safeProductCopy(product.storageInstructions || product.careInstructions, STORAGE_COPY_FALLBACK),
    careInstructions: safeProductCopy(product.careInstructions, STORAGE_COPY_FALLBACK),
    image: product.image,
    images,
    imageAlt: safeProductCopy(product.imageAlt, product.name),
    price,
    priceCents: product.priceCents,
    stock: product.stock,
    currentStock:product.currentStock,
    inStock:product.inStock,
    purchaseStatus:product.purchaseStatus,
    isPreorder: product.isPreorder,
    sku: product.sku,
    catalogObjectId: product.catalogObjectId,
    variationId: product.variationId,
    squareVariationId: product.squareVariationId,
    squareData: product.squareData?.variationId ? { variationId: product.squareData.variationId } : undefined,
    checkoutReady: isArchivedProduct(product) ? false : product.checkoutReady,
    checkoutUnavailableReason: isArchivedProduct(product)
      ? 'This archived item is not available to order.'
      : product.checkoutUnavailableReason,
    marketExclusive: product.marketExclusive,
    fulfillmentType: product.fulfillmentType,
    activeWeeklyMenu: product.activeWeeklyMenu,
    weeklyStatus: product.weeklyStatus,
    soldOut: product.soldOut,
    preorderOnly: product.preorderOnly,
    marketPickupOnly: product.marketPickupOnly,
    seasonal: product.seasonal,
    recommendedUse: safeProductCopy(product.recommendedUse || product.howToUse || product.usageInstructions, ''),
    allergens: Array.isArray(product.allergens) ? product.allergens : [],
    pickupAvailability: safeProductCopy(product.pickupAvailability, ''),
    shippingAvailability: safeProductCopy(product.shippingAvailability, ''),
    inventoryStatus: product.inventoryStatus,
    pairings: Array.isArray(product.pairings) ? product.pairings : [],
    variations,
    ingredients,
    createdAt: product.createdAt?.toISOString?.() || product.createdAt,
    updatedAt: product.updatedAt?.toISOString?.() || product.updatedAt,
    syncedAt: product.syncedAt?.toISOString?.() || product.syncedAt,
  };
}

// Generate metadata for SEO
export async function generateMetadata({ params }) {
  const { slug } = await params;
  
  try {
    const product=await loadSelectedProduct(slug);
    
    if (!product) {
      return {
        title: 'Product Not Found | Taste of Gratitude',
        description: 'The product you\'re looking for could not be found.',
        robots: { index: false, follow: false }
      };
    }
    
    const enrichedProduct = mergeWithCuratedProduct(product);
    const description = safeProductCopy(enrichedProduct.seoDescription || enrichedProduct.shortDescription || enrichedProduct.description).substring(0, 160);

    return {
      title: enrichedProduct.seoTitle || `${enrichedProduct.name} | Taste of Gratitude`,
      description,
      robots: isArchivedProduct(product) || isArchivedProduct(enrichedProduct) ? { index: false, follow: false } : undefined,
      alternates: {
        canonical: `/product/${enrichedProduct.slug || slug}`,
      },
      openGraph: {
        title: enrichedProduct.name,
        description,
        images: enrichedProduct.images?.[0] || enrichedProduct.image ? [{ url: enrichedProduct.images?.[0] || enrichedProduct.image }] : []
      }
    };
  } catch (error) {
    console.error('[Product Metadata] Error:', error);
    const curatedProduct = getProductBySlugOrId(slug);
    if (curatedProduct) {
      return {
        title: curatedProduct.seoTitle,
        description: curatedProduct.seoDescription,
        alternates: { canonical: `/product/${curatedProduct.slug}` },
        openGraph: {
          title: curatedProduct.name,
          description: curatedProduct.seoDescription,
          images: [{ url: curatedProduct.image }]
        }
      };
    }
    return {
      title: 'Product | Taste of Gratitude',
      description: PRODUCT_COPY_FALLBACK,
      robots: { index: false, follow: false }
    };
  }
}

// Main SSR Page Component
export default async function ProductPage({ params }) {
  const { slug } = await params;

  // The former curated name was a duplicate of Square's live Blue Lotus.
  // Preserve old bookmarks without displaying a second uncheckoutable gel.
  if (slug === 'blue-lotus-gel') permanentRedirect('/product/blue-lotus');

  if (!slug) {
    notFound();
  }
  
  try {
    const product=await loadSelectedProduct(slug);
    if (!product && !tursoPreviewSelected() && await weeklyDetail(slug) === null) {
      return <UnavailableItem />;
    }

    if (!product) {
      console.log(`[Product SSR] Product not found for slug: ${slug}`);
      // Missing products must be 404s, not indexable soft-404 storefront pages.
      notFound();
    }
    
    const serializedProduct = serializeProductForClient(product);
    
    console.log(`[Product SSR] Successfully loaded product: ${serializedProduct.name}`);
    
    const mint = counterDrinks.find(drink => drink.sample === '03');
    return <main id="product-main">
      {product.weeklyPick && mint && product.id === mint.itemId && product.variationId === mint.variationId &&
        <p className="container py-4 font-semibold text-emerald-900">🍃 03 · Mint leaf · {product.name}</p>}
      <ProductDetailClient product={serializedProduct} slug={slug} />
    </main>;
    
  } catch (error) {
    // Next.js notFound() raises a special control-flow error; never swallow it.
    if (error?.digest?.startsWith?.('NEXT_HTTP_ERROR_FALLBACK')) throw error;
    if(tursoPreviewSelected())throw error;
    console.error('[Product SSR] Error fetching product:', error);
    return <UnavailableItem />;
  }
}

function UnavailableItem() {
  return <main id="product-main" className="container space-y-5 py-20">
    <h1 className="text-3xl font-semibold">This item isn’t available right now.</h1>
    <p>We can’t confirm it for this week. Your order has not been changed.</p>
    <Link href="/weekly-menu" className="inline-block rounded-full bg-emerald-950 px-6 py-3 text-white">See this week’s menu</Link>
  </main>;
}

// Force dynamic rendering - fetch products at request time
export const revalidate = 0;
