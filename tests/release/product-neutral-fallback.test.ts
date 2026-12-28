import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { PUBLIC_PRODUCT_COPY_FALLBACK } from '@/lib/public-product-copy';

vi.mock('@/lib/product-sync-engine', () => ({ UNIFIED_PRODUCTS_COLLECTION: 'unified_products' }));
vi.mock('@/data/products', () => ({
  getProductBySlugOrId: () => null, mergeWithCuratedProduct: (x:unknown) => x, toStorefrontProduct: (x:unknown) => x,
}));
afterEach(()=>{ vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const state = vi.hoisted(() => ({ record: null as any, unavailable: false }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); }, permanentRedirect: () => {} }));
vi.mock('@/lib/db-optimized', () => ({ connectToDatabase: async () => {
  if (state.unavailable) throw new Error('unavailable');
  return { db: { collection: () => ({ findOne: async () => state.record }) } };
} }));
vi.mock('../../app/product/[slug]/ProductDetailClient', () => ({ default: () => null }));

import ProductPage, { generateMetadata } from '@/app/product/[slug]/page';
const params = Promise.resolve({ slug: 'example' });
const storageFallback = 'Keep refrigerated and follow the storage instructions on the label.';

describe('product page neutral fallback', () => {
  // These fixtures exercise the legacy document adapter. The isolated Turso
  // projection has its own fixtures in request-catalog.test.ts.
  beforeEach(() => {
    vi.stubEnv('GITHUB_ACTIONS','false');
    vi.stubEnv('VERCEL_ENV',undefined);
    vi.stubEnv('DATABASE_PROVIDER',undefined);
    vi.stubEnv('TOG_DISPOSABLE_REQUEST_DB',undefined);
    state.unavailable = false; state.record = null; vi.stubGlobal('React', React); });

  it.each(['Lemonades & Juices', 'gels', 'unknown'])('uses neutral description, flavor, and storage for missing copy in %s', async category => {
    state.record = { id:'example', slug:'example', name:'Example', category, price:11.99, variations:[{ id:'size', name:'Regular', price:11.99 }] };
    const page:any = await ProductPage({ params });
    const product = page.props.children.props.product;
    const metadata:any = await generateMetadata({ params });
    expect(product.description).toBe(PUBLIC_PRODUCT_COPY_FALLBACK);
    expect(product.flavorNotes).toBe(PUBLIC_PRODUCT_COPY_FALLBACK);
    expect(product.storageInstructions).toBe(storageFallback);
    expect(product.careInstructions).toBe(storageFallback);
    expect(metadata.description).toBe(PUBLIC_PRODUCT_COPY_FALLBACK);
    expect(metadata.openGraph.description).toBe(PUBLIC_PRODUCT_COPY_FALLBACK);
    expect(product.category).toBe(category);
    expect(product.price).toBe(11.99);
    expect(product.variations[0].name).toBe('Regular');
  });

  it('uses neutral copy after unsupported claims are filtered and preserves supplied storage', async () => {
    state.record = { id:'example', slug:'example', name:'Example', category:'lemonades', description:'Boosts immunity.', storageInstructions:'Keep chilled; use within three days.' };
    const page:any = await ProductPage({ params });
    const product = page.props.children.props.product;
    const metadata:any = await generateMetadata({ params });
    expect(product.description).toBe(PUBLIC_PRODUCT_COPY_FALLBACK);
    expect(metadata.description).toBe(PUBLIC_PRODUCT_COPY_FALLBACK);
    expect(metadata.openGraph.description).toBe(PUBLIC_PRODUCT_COPY_FALLBACK);
    expect(product.storageInstructions).toBe('Keep chilled; use within three days.');
  });

  it('preserves safe flavor text and supplied care copy', async () => {
    state.record = { id:'example', slug:'example', name:'Example', description:'Pineapple, mango, and lemon.', careInstructions:'Refrigerate after opening.' };
    const page:any = await ProductPage({ params });
    const product = page.props.children.props.product;
    const metadata:any = await generateMetadata({ params });
    expect(product.description).toBe('Pineapple, mango, and lemon.');
    expect(product.flavorNotes).toBe('Pineapple, mango, and lemon.');
    expect(product.storageInstructions).toBe('Refrigerate after opening.');
    expect(metadata.description).toBe('Pineapple, mango, and lemon.');
  });

  it('uses neutral metadata when the backing store is unavailable', async () => {
    state.unavailable = true;
    const metadata:any = await generateMetadata({ params });
    expect(metadata.description).toBe(PUBLIC_PRODUCT_COPY_FALLBACK);
    expect(metadata.robots).toEqual({ index:false, follow:false });
  });
});
