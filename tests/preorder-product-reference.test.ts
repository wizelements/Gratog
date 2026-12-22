import { it as test } from 'vitest';
import assert from 'node:assert/strict';
import { resolvePreorderProductReference } from '../lib/preorder/product-reference.ts';

const menu = [
  { id: 'SQ-ONE', slug: 'melon-rita', name: 'Melon Rita' },
  { id: 'SQ-TWO', slug: 'gracious-roots', name: 'Gracious Roots' },
];

test('resolves a unique product by slug, id, or normalized display name', () => {
  assert.equal(resolvePreorderProductReference('melon-rita', menu)?.id, 'SQ-ONE');
  assert.equal(resolvePreorderProductReference('sq-two', menu)?.id, 'SQ-TWO');
  assert.equal(resolvePreorderProductReference('special-blend', [{ id: 'A', name: 'Special Blend' }])?.id, 'A');
});

test('rejects duplicate slugs and names instead of selecting the first', () => {
  const duplicates = [{ id: 'A', slug: 'melon-rita', name: 'Melon Rita' }, { id: 'B', slug: 'melon-rita', name: 'Melon Rita' }];
  assert.equal(resolvePreorderProductReference('melon-rita', duplicates), undefined);
  assert.equal(resolvePreorderProductReference('melon-rita', duplicates.toReversed()), undefined);
});

test('rejects collisions across slug, ID and normalized name', () => {
  assert.equal(resolvePreorderProductReference('melon-rita', [
    { id: 'A', slug: 'melon-rita', name: 'Melon' },
    { id: 'B', slug: 'another', name: 'Melon Rita' },
  ]), undefined);
  assert.equal(resolvePreorderProductReference('sq-one', [
    { id: 'SQ-ONE', name: 'First' }, { id: 'SQ-TWO', slug: 'sq-one', name: 'Second' },
  ]), undefined);
});

test('rejects unknown and blank references', () => {
  assert.equal(resolvePreorderProductReference('missing', menu), undefined);
  assert.equal(resolvePreorderProductReference('  ', menu), undefined);
  assert.equal(resolvePreorderProductReference('melon-rita', []), undefined);
});
