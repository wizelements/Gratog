import test from 'node:test';
import assert from 'node:assert/strict';
import { projectApprovedImages } from '../lib/approved-image-projection.mjs';

const base = () => ({
  product: { id: 'public-slug', squareId: 'item1', name: 'Existing', price: 11.99, stock: 3, images: ['old'], image: 'old' },
  approval: { itemId: 'item1', imageId: 'image1' },
  item: { id: 'item1', type: 'ITEM', item_data: { image_ids: ['image1', 'private'] } },
  image: { id: 'image1', type: 'IMAGE', image_data: { url: 'https://items-images-production.s3.us-west-2.amazonaws.com/files/abc/original.png' } },
});
const run = f => projectApprovedImages([f.product], [f.approval], [f.item], [f.image])[0];

test('only replaces image fields on an approved exact item and primary image', () => {
  const f = base();
  assert.deepEqual(run(f), { ...f.product, image: f.image.image_data.url, images: [f.image.image_data.url] });
});

test('unapproved, changed, deleted and duplicate objects leave current image unchanged', () => {
  for (const change of [
    f => { f.approval.itemId = 'another'; },
    f => { f.approval.imageId = 'another'; },
    f => { f.item.item_data.image_ids = ['private', 'image1']; },
    f => { f.item.is_deleted = true; },
    f => { f.image.is_deleted = true; },
    f => { f.product.squareId = undefined; },
  ]) { const f = base(); change(f); assert.deepEqual(run(f), f.product); }
  const f = base();
  assert.deepEqual(projectApprovedImages([f.product], [f.approval, f.approval], [f.item], [f.image])[0], f.product);
  assert.deepEqual(projectApprovedImages([f.product], [f.approval], [f.item, f.item], [f.image])[0], f.product);
  assert.deepEqual(projectApprovedImages([f.product], [f.approval], [f.item], [f.image, f.image])[0], f.product);
});

test('rejects attacker-controlled hosts, query strings and non-image object types', () => {
  for (const url of ['http://items-images-production.s3.us-west-2.amazonaws.com/files/abc/original.png', 'https://attacker.example/files/abc/original.png', 'https://items-images-production.s3.us-west-2.amazonaws.com/files/abc/original.png?token=secret', 'https://items-images-production.s3.us-west-2.amazonaws.com/private/abc']) {
    const f = base(); f.image.image_data.url = url; assert.deepEqual(run(f), f.product);
  }
  const f = base(); f.image.type = 'ITEM'; assert.deepEqual(run(f), f.product);
});

test('empty approval set makes no changes and does not expose unapproved images', () => {
  const f = base();
  assert.deepEqual(projectApprovedImages([f.product], [], [f.item], [f.image]), [f.product]);
});
