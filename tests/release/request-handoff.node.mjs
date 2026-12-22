import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canSelectOrderVariant, initialRequestFulfillment, isArchivedProduct } from '../../lib/request-handoff.mjs';

test('request-only and unavailable products cannot select a size that gets lost', () => {
  assert.equal(canSelectOrderVariant({checkoutReady:false,stock:10}), false);
  assert.equal(canSelectOrderVariant({stock:0}), false);
  assert.equal(canSelectOrderVariant({stock:2,checkoutReady:true}), true);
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
    name: 'Kissed by Gods', checkoutReady: true, stock: 0,
    variations: [
      { id: 'variation-16', name: '16oz', price: 11.99 },
      { id: 'variation-64', name: '64oz', price: 47.96 },
    ],
  };
  const before = structuredClone(product);
  assert.equal(canSelectOrderVariant(product), false);
  assert.deepEqual(product, before, 'selection policy must not mutate variation identities or prices');
  assert.equal(canSelectOrderVariant({ ...product, stock: 1 }), true, 'eligible cart items retain their selector');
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

test('both product detail and catalog variants use the same handoff gate', () => {
  const source = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
  const detail = source('app/product/[slug]/ProductDetailClient.jsx');
  const page = source('app/product/[slug]/page.jsx');
  assert.match(detail, /const canAddToCart = canSelectOrderVariant\(product\)/);
  assert.match(detail, /const needsOrderRequest = !checkoutReady \|\| \(!isMarketOnly && !canAddToCart\)/);
  assert.match(detail, /needsOrderRequest \? 'Request — no charge' : 'Reserve'/);
  assert.match(detail, /\/request-a-flavor\?product=blue-lotus-gel/);
  assert.match(detail, /!isArchived && !canAddToCart && product\.variations/);
  assert.match(detail, /isArchived \? \(/);
  assert.match(page, /isArchived: isArchivedProduct\(product\)/);
  for (const file of ['components/ProductCard.jsx', 'components/EnhancedProductCard.jsx']) {
    assert.match(source(file), /const allowVariantSelection = canSelectOrderVariant\(product\)/);
  }
});

