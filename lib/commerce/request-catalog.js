// Read-only projection for the isolated storefront. A database row is historical
// identity evidence, never a live offer, inventory count or payment instruction.
import { CURRENT_MENU } from '@/lib/square-menu-stock';
import { getCuratedStorefrontProducts, getProductBySlugOrId, toStorefrontProduct } from '@/data/products';
import { approvedUnitPriceCents } from '@/lib/merchant-pricing';
import { APPROVED_IMAGES } from '@/lib/approved-product-images.mjs';
import { requestOption, requestProductKey } from './request-options';
import { sanitizePublicProduct } from '@/lib/public-product-copy';
import { productMatchesCategory } from '@/lib/storefront-query';
import { findUnapprovedCurrentMenuItem } from '@/lib/order-admission';
import { isArchivedProduct } from '@/lib/request-handoff.mjs';

export function inquiryStorefront() {
  return process.env.VERCEL_ENV === 'preview' ||
    (process.env.VERCEL_ENV !== 'production' && process.env.DATABASE_PROVIDER === 'turso') ||
    (!process.env.VERCEL_ENV && !!process.env.TOG_DISPOSABLE_REQUEST_DB) ||
    (!process.env.VERCEL_ENV && process.env.GITHUB_ACTIONS === 'true' && !process.env.TURSO_DATABASE_URL);
}

const known = CURRENT_MENU.map(item=>{
  const images=APPROVED_IMAGES.filter(image=>image.slug===item.slug);
  return { ...item, identity:images.length===1?images[0]:null, option:requestOption(item.slug) };
});

export async function loadCatalogReferences(db) {
  const keys=known.filter(item=>item.identity && item.option).map(item=>item.identity.itemId);
  const result=await db.execute({
    sql:`SELECT p.square_catalog_id AS item, p.active AS listed, v.square_variation_id AS variation,
                v.active AS enabled, v.price_cents AS cents, v.currency
         FROM products p LEFT JOIN product_variations v ON v.product_id=p.id
         WHERE p.square_catalog_id IN (${keys.map(()=>'?').join(',')}) LIMIT 101`,
    args:keys,
  });
  if(result.rows.length>100)throw Error('CATALOG_REVIEW_REQUIRED');
  return result.rows;
}

export function requestCatalog(rows=null, category=null) {
  const curated=getCuratedStorefrontProducts();
  return known.flatMap(item=>{
    const {slug,identity,option}=item;
    const cents=approvedUnitPriceCents(item);
    const details=curated.find(p=>p.slug===slug);
    const unpriced=slug==='soursop-chai-gel';
    if((!unpriced&&(!Number.isSafeInteger(cents)||cents<=0))||findUnapprovedCurrentMenuItem([item]))return [];
    const market=item.kind==='lemonade';
    if(market&&!details)return [];
    const matches=identity && option && rows ? rows.filter(r=>r.item===identity.itemId && r.variation===option.id):[];
    const match=matches.length===1?matches[0]:null;
    const verified=!unpriced && match && match.listed===1 && match.enabled===1 && match.currency==='USD' && match.cents===cents;
    const image=details?.image || identity?.replacement || null;
    const label=item.kind==='gel'?'16 oz':(option?.label || details?.size || '');
    const product=sanitizePublicProduct({
      ...details, id:slug, slug, name:item.name, aliases:item.aliases,
      intelligentCategory:item.kind==='gel'?'Sea Moss Gels':'Lemonades & Juices',
      category:details?.category || (item.kind==='gel'?'gels':'juices'),
      description:details?.shortDescription || (item.kind==='gel'?'Ask about this 16 oz sea moss gel.':'Ask about this juice and current sizes.'),
      ingredients:details?.ingredients || [], image, images:image?[image]:[],
      priceCents:unpriced?null:cents, price:unpriced?null:cents/100, size:label,
      // No synthetic identifiers, alternate-size estimates or sale options.
      variations:[], variationId:null, catalogObjectId:null, squareData:null,
      marketExclusive:market, marketPickupOnly:market, isPreorder:false, preorderOnly:false,
      activeWeeklyMenu:false, weeklyStatus:'unconfirmed', inventoryStatus:'unverified',
      pickupAvailability:'Confirm pickup before traveling.', shippingAvailability:'Ask about eligibility.',
      stock:null, currentStock:null, inStock:false, inventoryVerified:false,
      checkoutReady:false, purchaseStatus:'inquiry_only',
      checkoutUnavailableReason:'Ask us to confirm availability and the final total. No payment or hold.',
      source:'request_catalog', referenceStatus:verified?'reference_matched':'needs_confirmation'
    });
    return !category || productMatchesCategory(product,category) ? [product] : [];
  });
}

export async function readRequestCatalog(filters={}) {
  let rows=null;
  try {
    const {requestDatabase}=await import('./request-database.mjs');
    rows=await loadCatalogReferences(requestDatabase());
  } catch {
    // Keep the reviewed inquiry menu accessible without invoking another store.
  }
  let products=requestCatalog(rows, filters.category);
  if(filters.marketId){
    // Unconfirmed or mismatched markets cannot inherit the full catalog.
    try{
      const {readPublicSelection}=await import('@/lib/menus/read-public-selection');
      const [menu]=await readPublicSelection();
      products=menu?.marketId && menu.marketId===filters.marketId?
        products.filter(p=>p.marketPickupOnly && menu.linkedProducts.includes(p.slug)):[];
    }catch{products=[];}
  }
  return {products,source:rows?'turso_request_catalog':'reviewed_inquiries_only'};
}

export async function requestProduct(slug){
  const {products}=await readRequestCatalog();
  const key=requestProductKey(slug);
  const product=products.find(row=>row.slug===key);
  if(product)return product;
  const legacy=getProductBySlugOrId(key);
  if(!legacy)return null;
  const archived=toStorefrontProduct(legacy);
  if(!isArchivedProduct(archived)&&!findUnapprovedCurrentMenuItem([archived]))return null;
  return {...archived,isArchived:true,checkoutReady:false,variations:[],stock:null,inStock:false};
}
