import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PUBLIC_PRODUCT_COPY_FALLBACK } from '@/lib/public-product-copy';

beforeEach(()=>{ vi.stubGlobal('React',React); });
afterEach(()=>{ vi.unstubAllGlobals(); });
vi.mock('@/components/RetentionForm', () => ({ default: () => null }));
vi.mock('@/components/Breadcrumbs', () => ({ default: () => null, getProductBreadcrumbs: () => [] }));
vi.mock('@/components/ProductVisual', () => ({ default: () => null }));
vi.mock('@/lib/product-visual', () => ({ getTrustedProductImages: () => [] }));
vi.mock('@/lib/cart-engine', () => ({ addToCart: vi.fn() }));
vi.mock('@/utils/analytics', () => ({ track: vi.fn() }));
vi.mock('@/data/products', () => ({ getActiveProducts:()=>[], getProductBySlugOrId:()=>null }));
vi.mock('next/image', () => ({ default: (props: any) => React.createElement('img', { alt: props.alt || '' }) }));
vi.mock('next/link', () => ({ default: (props: any) => React.createElement('a', { href: props.href }, props.children) }));
vi.mock('next/script', () => ({ default: () => null }));
vi.mock('@/components/ui/button', () => ({ Button: (props: any) => React.createElement('div', null, props.children) }));
vi.mock('@/components/ui/card', () => ({ Card: (props: any) => React.createElement('div', null, props.children), CardContent: (props: any) => React.createElement('div', null, props.children) }));
vi.mock('@/components/ui/tabs', () => ({ Tabs: (props: any) => React.createElement('div', null, props.children), TabsList: (props: any) => React.createElement('div', null, props.children), TabsTrigger: (props: any) => React.createElement('div', null, props.children), TabsContent: (props: any) => React.createElement('div', null, props.children) }));

import ProductDetailClient from '@/app/product/[slug]/ProductDetailClient';

describe('product detail client fallback', () => {
  it.each(['lemonades', 'gels', 'unknown'])('uses the neutral ingredient fallback for %s when no ingredients exist', category => {
    const product = { id:'example', slug:'example', name:'Example', category, price:11.99, ingredients:[] };
    const html = renderToStaticMarkup(React.createElement(ProductDetailClient, { product, slug:'example' }));
    expect(html).toContain(PUBLIC_PRODUCT_COPY_FALLBACK);
    expect(html).not.toContain('Small-batch sea moss product with simple ingredients.');
  });

  it('keeps supplied ingredients and skips missing-ingredient fallback', () => {
    const product = { id:'example', slug:'example', name:'Example', category:'lemonades', price:11.99, ingredients:[{ name:'Pineapple' }] };
    const html = renderToStaticMarkup(React.createElement(ProductDetailClient, { product, slug:'example' }));
    expect(html).toContain('Pineapple');
    expect(html).not.toContain(PUBLIC_PRODUCT_COPY_FALLBACK);
  });
});
