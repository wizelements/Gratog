import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalogAvailabilityLabel, canSelectOrderVariant, hasPositiveCheckoutStock, initialRequestFulfillment, isArchivedProduct, marketPreorderHref, marketContactHref, marketContactMessage } from '../../lib/request-handoff.mjs';

test('request-only and unavailable products cannot select a size that gets lost', () => {
  assert.equal(canSelectOrderVariant({checkoutReady:false,stock:10}), false);
  assert.equal(canSelectOrderVariant({stock:0}), false);
  assert.equal(canSelectOrderVariant({stock:2,checkoutReady:true,inventoryVerified:true}), true);
  assert.equal(canSelectOrderVariant({stock:0,preorderOnly:true}), false);
  assert.equal(canSelectOrderVariant({stock:3,marketPickupOnly:true}), false);
  assert.equal(canSelectOrderVariant(null), false);
});
test('requested fulfillment survives the entry link', () => {
  assert.equal(initialRequestFulfillment('delivery'), 'delivery');
  assert.equal(initialRequestFulfillment('shipping'), 'shipping');
  assert.equal(initialRequestFulfillment('unexpected'), 'pickup');
  assert.equal(initialRequestFulfillment(null), 'pickup');
});

test('an out-of-stock product with genuine 16oz and 64oz variations cannot offer a size that the request form drops', () => {
  const product = {
    name: 'Kissed by Gods', checkoutReady: true, inventoryVerified: true, stock: 0,
    variations: [
      { id: 'variation-16', name: '16oz', price: 11.99 },
      { id: 'variation-64', name: '64oz', price: 47.96 },
    ],
  };
  const before = structuredClone(product);
  assert.equal(canSelectOrderVariant(product), false);
  assert.deepEqual(product, before, 'selection policy must not mutate variation identities or prices');
  assert.equal(canSelectOrderVariant({ ...product, stock: 1 }), false, 'unverified variation stock is not treated as available');
  const verified = product.variations.map(variation => ({ ...variation, inventoryVerified: true, stock: 2 }));
  assert.equal(canSelectOrderVariant({ ...product, stock: 1, variations: verified }), true, 'individually verified variants retain the selector');
  assert.equal(canSelectOrderVariant({ ...product, stock: 1, variations: [verified[0], { ...verified[1], stock: 0 }] }), false, 'a sold-out option cannot be offered');
  assert.equal(canSelectOrderVariant({ ...product, stock: 1, variations: [verified[0], { ...verified[1], soldOut: true }] }), false, 'contradictory variant flags fail closed');
  assert.equal(canSelectOrderVariant({ ...product, checkoutReady: false, stock: 1 }), false);
  assert.equal(canSelectOrderVariant({ ...product, stock: 1, marketExclusive: true }), false);
});

test('curated inactive records remain archived even after merging an active Square record', () => {
  const mixed = {
    name: 'Pineapple Basil', category: 'inactive', weeklyStatus: 'inactive',
    inventoryStatus: 'inactive', seoTitle: 'Archived Product | Taste of Gratitude',
    checkoutReady: true, stock: 2, variations: [{ id: 'merchant-variant', name: '16oz', price: 11.99 }],
  };
  assert.equal(isArchivedProduct(mixed), true);
  assert.equal(canSelectOrderVariant(mixed), false);
  assert.equal(isArchivedProduct({ seoTitle: ' Archived Product | Taste of Gratitude' }), true);
  assert.equal(isArchivedProduct({ squareIsArchived: true }), true);
  assert.equal(isArchivedProduct({ category: 'lemonades', weeklyStatus: 'active', seoTitle: 'Active drink | Taste of Gratitude' }), false);
});

test('unknown, contradictory and unverified inventory fail closed', () => {
  const ready = { checkoutReady: true, inventoryVerified: true, stock: 2, inStock: true };
  assert.equal(hasPositiveCheckoutStock(ready), true);
  for (const partial of [
    { checkoutReady: undefined }, { checkoutReady: false },
    { inventoryVerified: undefined }, { inventoryVerified: false },
    { stock: undefined }, { stock: null }, { stock: '' }, { stock: false }, { stock: [2] }, { stock: 'not a number' },
    { stock: 0 }, { stock: -1 }, { soldOut: true }, { inStock: false },
    { inventoryStatus: 'sold_out' }, { inventoryStatus: 'inactive' },
    { availability: 'unverified' }, { availability: 'unavailable' },
  ]) {
    assert.equal(hasPositiveCheckoutStock({ ...ready, ...partial }), false, JSON.stringify(partial));
    assert.equal(canSelectOrderVariant({ ...ready, ...partial }), false, JSON.stringify(partial));
  }
  assert.equal(hasPositiveCheckoutStock({ ...ready, stock: '2' }), true);
  assert.equal(hasPositiveCheckoutStock({ ...ready, variations: [{ stock: 0, inventoryVerified: true }] }), false);
  assert.equal(hasPositiveCheckoutStock({ ...ready, variations: [{ stock: 2, inventoryVerified: false }] }), false);
  assert.equal(hasPositiveCheckoutStock({ ...ready, variations: [{ stock: 2, inventoryVerified: true, soldOut: true }] }), false);
  assert.equal(hasPositiveCheckoutStock({ ...ready, variations: [{ stock: 2, inventoryVerified: true }] }), true);
});

test('market preorder links carry the product slug through URL encoding', () => {
  const href = new URL(marketPreorderHref('kissed-by-gods'), 'https://example.test');
  assert.equal(href.pathname, '/preorder');
  assert.equal(href.searchParams.get('product'), 'kissed-by-gods');
  assert.equal(new URL(marketPreorderHref('tea & mint'), 'https://example.test').searchParams.get('product'), 'tea & mint');
});

test('the contact fallback preserves product and market without promising a reservation', () => {
  const url = new URL(marketContactHref('kissed-by-gods', 'serenbe'), 'https://example.test');
  assert.equal(url.searchParams.get('product'), 'kissed-by-gods');
  assert.equal(url.searchParams.get('market'), 'serenbe');
  assert.equal(url.searchParams.get('request'), 'market-preorder');
  const text = marketContactMessage('Kissed by Gods', 'Serenbe Farmers Market');
  assert.match(text, /Kissed by Gods.*Serenbe Farmers Market/);
  assert.match(text, /confirm the details and price/);
  assert.doesNotMatch(text, /confirmed|reserved|paid/i);
});

test('both product detail and catalog variants use the same handoff gate', () => {
  const source = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
  const detail = source('app/product/[slug]/ProductDetailClient.jsx');
  const page = source('app/product/[slug]/page.jsx');
  assert.match(detail, /const canAddToCart = canSelectOrderVariant\(product\)/);
  assert.match(detail, /marketPreorderHref\(product\?\.slug \|\| product\?\.id \|\| slug\)/);
  assert.match(detail, /const needsOrderRequest = !isMarketOnly && !canAddToCart/);
  assert.match(detail, /needsOrderRequest \? 'Request — no charge' : 'Market options'/);
  assert.match(detail, /\/request-a-flavor\?product=blue-lotus-gel/);
  assert.match(detail, /!isArchived && !canAddToCart && product\.variations/);
  assert.match(detail, /isArchived \? \(/);
  assert.match(page, /isArchived: isArchivedProduct\(product\)/);
  assert.match(page, /inventoryVerified: product\.inventoryVerified === true/);
  assert.match(page, /inventoryStatus: product\.inventoryStatus/);
  assert.match(source('components/QuickAddButton.jsx'), /const checkoutReady = hasPositiveCheckoutStock\(product\)/);
  for (const file of ['components/ProductCard.jsx', 'components/EnhancedProductCard.jsx']) {
    assert.match(source(file), /const allowVariantSelection = canSelectOrderVariant\(product\)/);
  }
});


test('a size inquiry retains the requested label, displayed estimate and market without a claim of stock',async()=>{
  const {sizeInquiryHref,sizeInquiryText}=await import('../../lib/request-handoff.mjs');
  const link=sizeInquiryHref('kissed-by-gods','64oz',4796,'serenbe',null);
  const url=new URL(link,'https://example.invalid');
  assert.equal(url.pathname,'/contact');
  assert.equal(url.searchParams.get('market'),'serenbe');
  assert.equal(url.searchParams.get('product'),'kissed-by-gods');
  const text=sizeInquiryText(url.searchParams,'Kissed by Gods','Serenbe Farmers Market');
  assert.match(text,/64 oz Kissed by Gods at Serenbe Farmers Market/);
  assert.match(text,/\$47\.96/);
  assert.doesNotMatch(text,/\$11\.99|16 oz|reserved|charged/i);
  const bad=new URL(sizeInquiryHref('x','a\nb',-1,null,'delivery'),'https://example.invalid');
  assert.equal(bad.searchParams.has('size'),false);
  assert.equal(bad.searchParams.has('seenCents'),false);
  assert.match(sizeInquiryText(bad.searchParams,'This flavor'),/for delivery/);
});

test('listing flags and counts do not promise a market visit or a reservation', () => {
  for (const item of [{stock:0}, {stock:2}, {stock:12,inventoryVerified:false}]) {
    assert.equal(catalogAvailabilityLabel(item),'Check availability');
  }
  assert.equal(catalogAvailabilityLabel({isPreorder:true,stock:0}),'Ask about market pickup');
  assert.equal(catalogAvailabilityLabel({soldOut:true,isPreorder:true}),'Sold out');
  assert.equal(catalogAvailabilityLabel({isArchived:true}),'Archived');
  assert.equal(catalogAvailabilityLabel({stock:1,inventoryVerified:true,checkoutReady:true}),null);
  for (const path of ['components/ProductCard.jsx','components/EnhancedProductCard.jsx']) {
    const code=readFileSync(new URL('../../'+path,import.meta.url),'utf8');
    assert.match(code,/catalogAvailabilityLabel\(product\)/);
    assert.doesNotMatch(code,/Preorder for Saturday|Preorder for market pickup|Limited stock/);
  }
});

test('editable inquiries match merchant capitalization without altering the catalog',async()=>{
  const {sizeInquiryText}=await import('../../lib/request-handoff.mjs');
  assert.match(marketContactMessage('Supplemint','Serenbe'),/SuppleMint at Serenbe/);
  assert.match(sizeInquiryText(new URLSearchParams('size=16oz&seenCents=1199'),'Supplemint','Serenbe'),
    /16 oz SuppleMint at Serenbe.*\$11\.99/);
});

test('descriptive pickup copy cannot advertise an occurrence on an inquiry-only product',()=>{
  const detail=readFileSync(new URL('../../app/product/[slug]/ProductDetailClient.jsx',import.meta.url),'utf8');
  assert.match(detail,/const pickupGuidance = isMarketOnly/);
  assert.match(detail,/isMarketOnly \|\| !checkoutReady \? pickupGuidance/);
  assert.match(detail,/Market pickup only. Please wait for confirmation/);
  assert.match(detail,/This archived item is unavailable for pickup/);
  assert.doesNotMatch(detail,/const pickupInfo = product\.pickupAvailability/);
});
