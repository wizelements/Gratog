/**
 * Scoped Turso buyer connection. Preview-only and explicit opt-in.
 *
 * Existing Mongo production checkout is deliberately unaffected. An unset
 * token, wrong branch, non-sandbox Square configuration or production DB URL
 * MUST refuse checkout before any order or payment side effect.
 */
const CERTIFICATION_BRANCHES=new Set(['feat/turso-checkout-recovery-20261017','integration/turso-closure-candidate-20261018','feat/turso-completion-20261019','feat/turso-lemonade-certification-20261027']);
export const TURSO_PREVIEW_DATABASE_NAME='gratog-migration-cert-20261018';
const STAGING_HOST='gratog-migration-cert-20261018-swatkins.aws-us-east-1.turso.io';

export class TursoPreviewRefusal extends Error {
  constructor(code, status=503) { super(code); this.code=code; this.status=status; }
}
/** @param {Record<string, string | undefined>} [env] */
export const tursoPreviewSelected = (env=process.env) =>
  String(env.DATABASE_PROVIDER||'').trim().toLowerCase()==='turso' ||
  (env.VERCEL_ENV==='preview' && env.VERCEL_GIT_COMMIT_REF==='feat/turso-lemonade-certification-20261027');

export function assertTursoPreviewEnvironment(env=process.env) {
  if (env.VERCEL_ENV !== 'preview' ||
      !CERTIFICATION_BRANCHES.has(env.VERCEL_GIT_COMMIT_REF) ||
      env.SQUARE_ENVIRONMENT !== 'sandbox' ||
      env.SQUARE_MOCK_MODE === 'true') {
    throw new TursoPreviewRefusal('TURSO_PREVIEW_ENVIRONMENT_BLOCKED');
  }
  const address=env.TURSO_STAGING_DATABASE_URL||'';
  let parsed;
  try { parsed = new URL(address.replace(/^libsql:/,'https:')); } catch {}
  if (!parsed || parsed.protocol!=='https:' || parsed.hostname!==STAGING_HOST ||
      !address.startsWith('libsql://') || parsed.username || parsed.password ||
      parsed.search || parsed.hash || parsed.pathname!=='/') {
    throw new TursoPreviewRefusal('TURSO_PREVIEW_TARGET_UNVERIFIED');
  }
  if (!env.TURSO_STAGING_AUTH_TOKEN || env.TURSO_STAGING_AUTH_TOKEN.length<24 ||
      !env.SQUARE_ACCESS_TOKEN || !env.SQUARE_LOCATION_ID ||
      !(env.ORDER_ACCESS_TOKEN_SECRET || env.JWT_SECRET)) {
    throw new TursoPreviewRefusal('TURSO_PREVIEW_CREDENTIALS_MISSING');
  }
  if(env.SQUARE_LOCATION_ID!=='LYSFJ7XXCPQG5')
    throw new TursoPreviewRefusal('TURSO_SQUARE_SANDBOX_SCOPE_MISMATCH');
  return {url:address,authToken:env.TURSO_STAGING_AUTH_TOKEN};
}
export async function openTursoPreview(env=process.env) {
  const config=assertTursoPreviewEnvironment(env);
  const {connect}=await import('@tursodatabase/serverless');
  return connect({...config,defaultQueryTimeout:15_000});
}

// Exact identities independently provisioned and read back from merchant
// MLQBBQPC574GR in Square Sandbox. Stock is separately verified in Turso;
// this catalog allowlist never grants inventory or preorder capacity.
const verifiedPreviewOffers=new Map([
  ['DDM6ISOPLK3ZKP6JAVV36BQU:3YUSTFWEJBWIXDCVBIT2DNGN',{name:'Calm Waters',cents:1199}],
  ['V3EOGQA2DTWBN4EEC3TWZURN:BVBOOMCBBSAWKK4ZP42JGLOV',{name:'SuppleMint',cents:1199}],
  ['2SCG2SA3N4TOEMKSXLSQJGHW:K6NKG3C44MQTDXFTTHHCIWKM',{name:'Gracious Roots',cents:1199}],
  ['YSAUUKCZSVHBN6TYFL34JOSZ:6PZ7M6XSF3FAH7ELMXAYIDJL',{name:'Kissed by Gods',cents:1199}],
  ['XL76VGNSN5RKNVRKXO5QET25:GFMPAA2DCRRIQOPJ47T3WTHV',{name:'Melon Rita',cents:1199}],
  ['LBFLQVN3ZSGQULHNDXE3WP4H:VIMU6X34SAMCOKBSAURGOZON',{name:'Passion Guava Pineapple Lemonade',cents:1199}],
]);
const blockedProductIds=new Set([
  // Shared Square ID incorrectly labeled as Pineapple Mango vs Vitamin Sea.
  'F2YVC7OVRYJU575JXROKFHFT',
]);
const validKey=x=>typeof x==='string'&&x.length>0&&x.length<=120;
const dollar=n=>n/100;
const scopedInventoryJoin="LEFT JOIN checkout_inventory_scopes i ON i.product_id=p.id AND i.variation_id=v.id AND i.location_id=? "+
  "AND i.active=1 AND julianday(i.verified_at)<=julianday('now') AND julianday(i.verified_until)>julianday('now') "+
  "AND NOT EXISTS (SELECT 1 FROM checkout_stock_claim_items ci JOIN checkout_stock_claims c ON c.order_id=ci.order_id "+
  "WHERE ci.product_id=p.id AND c.scope_version=0 AND c.status='reserved') ";
const sandboxLocation='LYSFJ7XXCPQG5';
export async function priceTursoPreviewCart(db, {cart,fulfillmentType,appliedCoupon,couponCode,deliveryTip,
  customer,shippingAddress,deliveryAddress}={}, {forReservation=false}={}) {
  if (!Array.isArray(cart)||cart.length===0||cart.length>50)
    throw new TursoPreviewRefusal('CART_INVALID',422);
  // services/order.ts sends pickup_market and pickup_dunwoody, not "pickup".
  // Restrict to exactly recognized pickup variants, not broad substring matches.
  if (!['pickup','pickup_market','pickup_dunwoody'].includes(fulfillmentType)) {
    // No shipping/delivery fee may be guessed or silently zeroed.
    throw new TursoPreviewRefusal('TURSO_FULFILLMENT_NOT_CERTIFIED',422);
  }
  if (appliedCoupon||couponCode||Number(deliveryTip||0)!==0 ||
      shippingAddress||deliveryAddress) {
    throw new TursoPreviewRefusal('TURSO_PROMOTION_OR_ADDRESS_NOT_CERTIFIED',422);
  }
  if (!customer||typeof customer!=='object' ||
      typeof customer.name!=='string'||customer.name.trim().length<2 ||
      typeof customer.email!=='string'||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) {
    throw new TursoPreviewRefusal('BUYER_CONTACT_INVALID',422);
  }
  const items=[];
  let subtotalCents=0;
  const seen=new Set();
  for(const raw of cart) {
    const productId=raw?.productId||raw?.id;
    const variationId=raw?.variationId||null;
    const quantity=raw?.quantity;
    if(!validKey(productId)||!validKey(variationId)||!Number.isSafeInteger(quantity)||
       quantity<1||quantity>50||seen.has(productId+':'+variationId)||
       blockedProductIds.has(productId)) {
      throw new TursoPreviewRefusal('TURSO_ITEM_NOT_CERTIFIED',422);
    }
    seen.add(productId+':'+variationId);
    const reviewed=verifiedPreviewOffers.get(productId+':'+variationId);
    if(!reviewed)throw new TursoPreviewRefusal('TURSO_CATALOG_AUTHORITY_UNCERTIFIED',409);
    const row=await db.get(
      'SELECT p.id,p.name,p.active,v.id AS variation_id,v.name AS variation_name,'+
      'v.price_cents,v.currency,v.active AS variation_active,v.square_variation_id,'+
      'i.current_stock,i.active AS stock_active '+
      'FROM products p JOIN product_variations v ON v.product_id=p.id '+
      scopedInventoryJoin+'WHERE p.id=? AND v.id=?',
      sandboxLocation,productId,variationId
    );
    const unitPriceCents=Number(row?.price_cents);
    if(!row||row.name!==reviewed.name||unitPriceCents!==reviewed.cents||Number(row.active)!==1||Number(row.variation_active)!==1||
       row.currency!=='USD'||row.square_variation_id!==variationId||!Number.isSafeInteger(unitPriceCents)||
       unitPriceCents<500||(!forReservation&&(Number(row.stock_active)!==1||
       !Number.isSafeInteger(row.current_stock)||row.current_stock<quantity))) {
      throw new TursoPreviewRefusal('TURSO_ITEM_UNAVAILABLE_OR_CATALOG_MISMATCH',409);
    }
    const lineTotalCents=unitPriceCents*quantity;
    if(!Number.isSafeInteger(lineTotalCents)) throw new TursoPreviewRefusal('CART_TOTAL_INVALID',422);
    subtotalCents+=lineTotalCents;
    if(!Number.isSafeInteger(subtotalCents))throw new TursoPreviewRefusal('CART_TOTAL_INVALID',422);
    items.push({
      productId,variationId,name:row.name,quantity,unitPriceCents,lineTotalCents,
      catalogObjectId:variationId,size:row.variation_name||'Regular',
    });
  }
  // Taxes or supplemental fees require server-authoritative checkout logic;
  // no inference from browser-supplied totals.
  return {items,subtotalCents,taxCents:0,totalCents:subtotalCents,
    total:dollar(subtotalCents),subtotal:dollar(subtotalCents),currency:'USD'};
}

/** Read model used by both server bootstrap and /api/products in Turso Preview. */
export async function getTursoPreviewStorefrontSnapshot(filters={}) {
  return readScopedPreviewStorefront(await openTursoPreview(),filters);
}
export async function readScopedPreviewStorefront(db,filters={}) {
  const rows=await db.all(
    'SELECT p.id,p.name,p.description,p.slug,p.active,p.metadata_json,'+
    'v.id AS variation_id,v.name AS variation_name,v.price_cents,v.currency,'+
    'v.active AS variation_active,v.square_variation_id,i.current_stock,i.active AS stock_active '+
    'FROM products p LEFT JOIN product_variations v ON v.product_id=p.id '+
    scopedInventoryJoin+'ORDER BY p.name,v.id',sandboxLocation
  );
  const products=[];
  for(const row of rows) {
    if(!row.variation_id)continue;
    const offer=verifiedPreviewOffers.get(row.id+':'+row.variation_id);
    // Never advertise imported legacy Mongo catalog identities on the isolated
    // six-lemonade Sandbox Preview, even as unavailable checkout items.
    if(!offer)continue;
    const stock=row.current_stock;
    const cents=Number(row.price_cents);
    const sellable=Boolean(offer && offer.name===row.name && offer.cents===cents && row.square_variation_id===row.variation_id &&
      Number(row.active)===1 && Number(row.variation_active)===1 &&
      Number(row.stock_active)===1 && Number.isSafeInteger(stock) && stock>0);
    let metadata={};try{metadata=JSON.parse(row.metadata_json||'{}')}catch{}
    const category=String(metadata.category||'Beverages').slice(0,60);
    const item={
      id:row.id,name:row.name,slug:row.slug||row.id,
      description:row.description||'',
      category,size:row.variation_name||'Regular',
      price:Number.isSafeInteger(cents)&&cents>0?cents/100:null,
      priceCents:Number.isSafeInteger(cents)?cents:null,
      variationId:row.variation_id,catalogObjectId:row.variation_id,
      variations:[{id:row.variation_id,name:row.variation_name,price:cents/100,
        priceCents:cents}],
      stock:Number.isSafeInteger(stock)?Math.max(0,stock):null,
      currentStock:Number.isSafeInteger(stock)?Math.max(0,stock):null,
      inStock:sellable,checkoutReady:sellable,
      purchaseStatus:sellable?'available':'unavailable',
      checkoutUnavailableReason:sellable?undefined:
        'Online stock or Square catalog identity has not been certified for this selection.',
    };
    if(filters.category && String(filters.category).toLowerCase()!==category.toLowerCase())continue;
    products.push(item);
  }
  const counts=new Map();
  for(const p of products)counts.set(p.category,(counts.get(p.category)||0)+1);
  return {products,categories:[...counts].map(([name,count])=>({name,count})),
    totalCount:products.length,source:'turso-isolated-preview',
    isFallback:false,integrityReports:[]};
}

/** Same authoritative SQL price engine used by payable Preview orders. */
export async function priceTursoPreviewVariations(db,lines) {
  if(!Array.isArray(lines)||!lines.length||lines.length>50)
    throw new TursoPreviewRefusal('CART_INVALID',422);
  const cart=[];
  for(const line of lines) {
    if(!validKey(line?.variationId)||!Number.isSafeInteger(line?.qty)||
       line.qty<1||line.qty>50)throw new TursoPreviewRefusal('CART_LINE_INVALID',422);
    const item=await db.get('SELECT product_id FROM product_variations WHERE id=?',line.variationId);
    if(!item?.product_id)throw new TursoPreviewRefusal('TURSO_ITEM_NOT_CERTIFIED',409);
    cart.push({productId:item.product_id,variationId:line.variationId,quantity:line.qty});
  }
  return priceTursoPreviewCart(db,{cart,fulfillmentType:'pickup',
    customer:{name:'Read-only cart quote',email:'quote@example.invalid'}});
}

/**
 * Validates real checkout pickup selection against migrated market authority.
 * The browser's "dunwoody" pickup has no matching active Turso market; never
 * create a payable order there until operations reconcile market ownership.
 */
export async function validateTursoPreviewPickup(db,{pickup,fulfillmentType}={},now=new Date()) {
  if(!['pickup','pickup_market','pickup_dunwoody'].includes(fulfillmentType)||
      !pickup || typeof pickup!=='object') {
    throw new TursoPreviewRefusal('TURSO_PICKUP_CONFIGURATION_INVALID',422);
  }
  const locationId=String(pickup.locationId||'').toLowerCase();
  if(locationId!=='serenbe'||fulfillmentType==='pickup_dunwoody') {
    throw new TursoPreviewRefusal('TURSO_PICKUP_LOCATION_NOT_CERTIFIED',422);
  }
  const market=await db.get(
    "SELECT id,name,day_of_week,active FROM markets "+
    "WHERE lower(name)=lower(?) LIMIT 1",
    'Serenbe Farmers Market'
  );
  if(!market || Number(market.active)!==1||Number(market.day_of_week)!==6) {
    throw new TursoPreviewRefusal('TURSO_PICKUP_MARKET_NOT_ACTIVE',422);
  }
  const selected=pickup.date;
  if(typeof selected!=='string'||
     !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(selected)||
     !Number.isFinite(Date.parse(selected))) {
    throw new TursoPreviewRefusal('TURSO_PICKUP_DATE_INVALID',422);
  }
  const toAtlantaDate=value=>{
    const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',
      year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(value);
    const get=k=>parts.find(p=>p.type===k)?.value;
    return get('year')+'-'+get('month')+'-'+get('day');
  };
  const pickupDay=toAtlantaDate(new Date(selected));
  const currentDay=toAtlantaDate(now);
  const utcMidnight=new Date(pickupDay+'T12:00:00Z');
  const days=Math.round((Date.parse(pickupDay+'T00:00:00Z')-
    Date.parse(currentDay+'T00:00:00Z'))/86_400_000);
  // No after-cutoff same-day promises. Delivery schedule may need dedicated
  // calendar authority before lifting this restriction.
  if(utcMidnight.getUTCDay()!==6||days<1||days>35) {
    throw new TursoPreviewRefusal('TURSO_PICKUP_DATE_NOT_CERTIFIED',422);
  }
  return {type:'pickup_market',pickup:{locationId:'serenbe',
    date:selected,marketId:market.id}};
}

/** Read-only parity for all six approved Sandbox offers. Zero stock is valid catalog data. */
export async function readTursoSandboxCatalogStatus(db) {
  let verifiedProducts=0,stockedProducts=0;
  for(const [key,offer] of verifiedPreviewOffers) {
    const [productId,variationId]=key.split(':');
    const row=await db.get(
      'SELECT p.name,p.active,v.price_cents,v.currency,v.active AS variation_active,v.square_variation_id,'+
      'i.current_stock,i.active AS stock_active FROM products p '+
      'JOIN product_variations v ON v.product_id=p.id '+
      scopedInventoryJoin+'WHERE p.id=? AND v.id=?',sandboxLocation,productId,variationId);
    const stock=row?.current_stock;
    if(!row||row.name!==offer.name||Number(row.price_cents)!==offer.cents||
      row.currency!=='USD'||Number(row.active)!==1||Number(row.variation_active)!==1||
      row.square_variation_id!==variationId)continue;
    verifiedProducts++;
    if(Number(row.stock_active)===1&&Number.isSafeInteger(stock)&&stock>0)stockedProducts++;
  }
  return {catalogVerified:verifiedProducts===verifiedPreviewOffers.size,
    expectedProducts:verifiedPreviewOffers.size,verifiedProducts,stockedProducts};
}
