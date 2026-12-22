import { describe, expect, it } from 'vitest';
import { getActiveWeeklyProducts, getProductBySlugOrId, mergeWithCuratedProduct } from '@/data/products';
import { getWeeklyMenuProducts } from '@/data/weeklyMenu';
import { APPROVED_IMAGES, approvedCuratedImage, approvedLiveImage } from '@/lib/approved-product-images.mjs';

const stripImages = (value: Record<string, any>) => {
  const { image, images, displayImage, ...rest } = value;
  return rest;
};

describe('approved Square imagery projection', () => {
  it('contains 13 unique verified item and image identities without unassigned designs', () => {
    expect(APPROVED_IMAGES).toHaveLength(13);
    expect(new Set(APPROVED_IMAGES.map(row => row.itemId)).size).toBe(13);
    expect(new Set(APPROVED_IMAGES.map(row => row.imageId)).size).toBe(13);
    expect(new Set(APPROVED_IMAGES.map(row => row.slug)).size).toBe(13);
    expect(APPROVED_IMAGES.some(row => ['gracious-roots', 'passion-guava-pineapple', 'elderberry-ginger', 'elderberry-cranberry', 'ruby-blend'].includes(row.slug))).toBe(false);
  });

  it('keeps the configured weekly lineup and uses approved images for mapped cards', () => {
    const menu = getWeeklyMenuProducts('all');
    expect(getActiveWeeklyProducts()).toEqual(menu);
    for (const slug of ['kissed-by-gods', 'supplemint', 'calm-waters', 'melon-rita']) {
      const entry = APPROVED_IMAGES.find(row => row.slug === slug)!;
      expect(getProductBySlugOrId(slug)?.image).toBe(entry.replacement);
      const product = menu.find(candidate => candidate.slug === slug);
      if (product) expect(product.image).toBe(entry.replacement);
    }
  });

  it('replaces observed stale image fields for the exact item without changing other data', () => {
    for (const entry of APPROVED_IMAGES) {
      for (const stale of entry.itemSources) {
        const product = { id: entry.itemId, image: stale, images: [stale, 'existing-secondary'], price: 13, slug: entry.slug };
        const result = approvedLiveImage(product);
        expect(result.image).toBe(entry.replacement);
        expect(result.images).toEqual([entry.replacement, 'existing-secondary']);
        expect(stripImages(result)).toEqual(stripImages(product));
        expect(approvedLiveImage({ ...product, id: 'AAAAAAAAAAAAAAAAAAAAAAAA' })).toEqual({ ...product, id: 'AAAAAAAAAAAAAAAAAAAAAAAA' });
      }
    }
  });

  it('keeps later or conflicting primary images and ambiguous identities unchanged', () => {
    const entry = APPROVED_IMAGES.find(row => row.slug === 'pineapple-basil')!;
    const original = { id: entry.itemId, squareId: entry.itemId, image: entry.itemSources[0], images: [entry.itemSources[0]], price: 11.99 };
    for (const patch of [
      { image: 'https://example.com/future.png' },
      { displayImage: 'https://example.com/future.png' },
      { images: ['https://example.com/future.png'] },
      { squareId: 'AAAAAAAAAAAAAAAAAAAAAAAA' },
    ]) {
      const item = { ...original, ...patch };
      expect(approvedLiveImage(item)).toEqual(item);
    }
    expect(approvedLiveImage(original, [entry, entry])).toEqual(original);
  });

  it('retains archive, variation and price information on the Pineapple Basil product page', () => {
    const entry = APPROVED_IMAGES.find(row => row.slug === 'pineapple-basil')!;
    const source = { id: entry.itemId, squareId: entry.itemId, slug: entry.slug, name: 'Pineapple Basil', image: entry.itemSources[0], images: [entry.itemSources[0]], variations: [{ id: '16oz', name: '16oz', price: 11.99 }, { id: '64oz', name: '64oz', price: 47.96 }], price: 11.99, squareIsArchived: true };
    const product = mergeWithCuratedProduct(source);
    expect(product.image).toBe(entry.replacement);
    expect(product.images[0]).toBe(entry.replacement);
    expect(product.squareIsArchived).toBe(true);
    expect(product.variations.map((v: any) => ({ name: v.name, price: v.price }))).toEqual(source.variations.map(v => ({ name: v.name, price: v.price })));
    expect(product.price).toBe(11.99);
    expect(getProductBySlugOrId('pineapple-basil')?.activeWeeklyMenu).toBe(false);
  });

  it('keeps a new image supplied only in images[] as the chosen primary', () => {
    const entry = APPROVED_IMAGES.find(row => row.slug === 'kissed-by-gods')!;
    const product = mergeWithCuratedProduct({ id: entry.itemId, squareId: entry.itemId, slug: entry.slug, name: 'Kissed by Gods', images: ['https://example.com/future.png'], price: 11.99 });
    expect((product as Record<string, any>).image).toBe('https://example.com/future.png');
  });

  it('requires the exact curated slug and source and leaves unmapped products alone', () => {
    const item = { id: 'unrelated', slug: 'unrelated', image: '/images/sea-moss-default.svg', price: 7 };
    expect(approvedCuratedImage(item)).toEqual(item);
    const entry = APPROVED_IMAGES.find(row => row.slug === 'melon-rita')!;
    const future = { id: entry.slug, slug: entry.slug, image: 'https://example.com/future.png' };
    expect(approvedCuratedImage(future)).toEqual(future);
  });
});
