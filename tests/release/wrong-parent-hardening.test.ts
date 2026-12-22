import { describe, expect, it } from 'vitest';
import { getProductBySlugOrId, mergeWithCuratedProduct, toStorefrontProduct } from '@/data/products';
import { APPROVED_IMAGES } from '@/lib/approved-product-images.mjs';
import { resolveProductVisual } from '@/lib/product-visual';
import { isLikelyImageReference, isPlaceholderLikeImage } from '@/lib/storefront-integrity';

describe('wrong Square parent must not inherit approved product imagery', () => {
  const entry = APPROVED_IMAGES.find(row => row.slug === 'kissed-by-gods')!;
  const wrong = 'AAAAAAAAAAAAAAAAAAAAAAAA';

  it.each([
    {},
    { image: '/images/sea-moss-default.svg' },
    { images: ['/images/sea-moss-default.svg'] },
    { displayImage: '/images/sea-moss-default.svg' },
    { image: '/images/sea-moss-default.svg', images: ['/images/sea-moss-default.svg'] },
  ])('does not project the mapped photo onto wrong parent with %j', patch => {
    const product = mergeWithCuratedProduct({ id: wrong, squareId: wrong, slug: entry.slug, name: 'Kissed by Gods', price: 11.99, ...patch });
    expect([product.image, product.displayImage, ...(product.images || [])]).not.toContain(entry.replacement);
    expect(resolveProductVisual(product).src).not.toBe(entry.replacement);
  });

  it('does not expose a mapped URL hidden in image-object candidates on the wrong parent', () => {
    const product = mergeWithCuratedProduct({ id: wrong, squareId: wrong, slug: entry.slug, name: 'Kissed by Gods', price: 11.99, image: { url: entry.replacement }, displayImage: { url: entry.replacement }, images: [{ url: entry.replacement }] });
    expect(resolveProductVisual(product).src).not.toBe(entry.replacement);
  });

  it('keeps approved fallback for the verified parent and for the explicit curated record', () => {
    const verified = mergeWithCuratedProduct({ id: entry.itemId, squareId: entry.itemId, slug: entry.slug, name: 'Kissed by Gods', price: 11.99 });
    expect(resolveProductVisual(verified).src).toBe(entry.replacement);
    const curated = getProductBySlugOrId(entry.slug)!;
    const direct = mergeWithCuratedProduct(toStorefrontProduct(curated));
    expect(resolveProductVisual(direct).src).toBe(entry.replacement);
  });

  it('refuses slug-only or conflicting parent IDs, and retains unrelated explicit images', () => {
    const missing = mergeWithCuratedProduct({ id: 'not-confirmed', slug: entry.slug, name: 'Kissed by Gods', price: 11.99 });
    expect(resolveProductVisual(missing).src).not.toBe(entry.replacement);
    const other = 'https://images.example.org/actual.png';
    const conflict = mergeWithCuratedProduct({ id: wrong, squareId: entry.itemId, slug: entry.slug, name: 'Kissed by Gods', image: other, price: 11.99 });
    expect(resolveProductVisual(conflict).src).toBe(other);
  });

  it('uses Square CDN URLs that are valid image candidates and not placeholders', () => {
    for (const row of APPROVED_IMAGES) {
      const url = new URL(row.replacement);
      expect(url.protocol).toBe('https:');
      expect(url.hostname).toBe('items-images-production.s3.us-west-2.amazonaws.com');
      expect(url.pathname).toMatch(/^\/files\/[a-f0-9]{40}\/original\.png$/);
      expect(isLikelyImageReference(row.replacement)).toBe(true);
      expect(isPlaceholderLikeImage(row.replacement)).toBe(false);
      expect(resolveProductVisual({ name: 'Taste of Gratitude', image: row.replacement }).src).toBe(row.replacement);
    }
  });
});
