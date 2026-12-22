import { describe, expect, it } from 'vitest';
import { mergeWithCuratedProduct } from '@/data/products';
import { APPROVED_IMAGES } from '@/lib/approved-product-images.mjs';

describe('Pineapple Mango existing product image', () => {
  const entry = APPROVED_IMAGES.find(row => row.itemId === 'GFSY4S76P5X5UV6EH5ZYC7W7')!;
  const old = 'https://items-images-production.s3.us-west-2.amazonaws.com/files/96f0c110f64fe8e83b55ecb4d9bf1771e08368c2/original.jpeg';
  const input = { id: entry.itemId, squareId: entry.itemId, slug:'pineapple-mango-lemonade', name:'Pineapple Mango Lemonade', image:old, images:[old], price:11.99, variations:[{ id:'6SSWAUSIEJIMPMXODY3DKKMI', name:'Regular', price:11.99 }] };

  it('replaces only the verified stale photo and retains product details', () => {
    const result = mergeWithCuratedProduct(input);
    expect(result.image).toBe(entry.replacement);
    expect(result.images).toEqual([entry.replacement]);
    expect(result.price).toBe(input.price);
    expect(result.variations.map((v: any) => ({ id:v.id, name:v.name, price:v.price }))).toEqual(input.variations);
  });

  it('does not replace images for a different parent or a later primary', () => {
    const wrong = { ...input, id:'AAAAAAAAAAAAAAAAAAAAAAAA', squareId:'AAAAAAAAAAAAAAAAAAAAAAAA' };
    expect(mergeWithCuratedProduct(wrong).image).toBe(old);
    const newer = { ...input, image:'https://images.example.org/later.png', images:['https://images.example.org/later.png'] };
    expect(mergeWithCuratedProduct(newer).image).toBe(newer.image);
  });
});
