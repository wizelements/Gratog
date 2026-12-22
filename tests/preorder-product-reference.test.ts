import { it as test } from 'vitest';
import assert from 'node:assert/strict';
import { resolvePreorderProductReference } from '../lib/preorder/product-reference.ts';

import { hasOneMarketOption, preorderEntryReview } from '../lib/preorder/entry';
import { sizeInquiryText, withMarketQuote } from '../lib/request-handoff.mjs';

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

const linked = { product: 'kissed-by-gods', market: 'serenbe' };
function reviewed(params: Parameters<typeof preorderEntryReview>[0]) {
  const review = preorderEntryReview(params);
  assert.ok(review, 'The cart must not mount for this link');
  const url = new URL(review.href, 'https://example.invalid');
  assert.equal(url.pathname, '/contact');
  assert.equal(url.hash, '#send-message');
  return { ...review, query: url.searchParams };
}

test('plain product and market links still go to market selection without an inquiry', () => {
  assert.equal(preorderEntryReview({}), null);
  assert.equal(preorderEntryReview({ ...linked, utm_source: 'homepage' }), null);
  assert.equal(preorderEntryReview({ marketId: 'serenbe', product: 'gracious-roots' }), null);
});

test('direct preorder size, market and quote survive as an editable question only', () => {
  const {query} = reviewed({ ...linked, size: '64oz', price: '47.96', email: 'private@example.invalid' });
  assert.equal(query.get('request'), 'market-preorder');
  assert.equal(query.get('market'), 'serenbe');
  assert.equal(query.get('product'), linked.product);
  assert.equal(query.get('seenCents'), '4796');
  assert.equal(query.has('email'), false);
  const text = sizeInquiryText(query, 'Kissed by Gods', 'Serenbe Farmers Market');
  assert.match(text, /64 oz Kissed by Gods at Serenbe Farmers Market.*\$47\.96.*confirm the current price/);
  assert.doesNotMatch(text, /\$11\.99|16 oz|reserved|charged/i);
});

test('a variation ID alone keeps its verified label and never chooses the first variation', () => {
  for (const key of ['variationId', 'variantId', 'catalogObjectId']) {
    const {query} = reviewed({ product: linked.product, marketId: 'serenbe', [key]: 'VSZHBA37GKBBUNT5ESKGGBW2' });
    assert.equal(query.get('size'), '64 oz');
    assert.equal(query.get('market'), 'serenbe');
    assert.equal(query.has('seenCents'), false);
  }
  assert.equal(reviewed({ ...linked, variationId: 'unknown' }).query.has('size'), false);
});

test('conflicting or repeated options never pick a winner, but keep independent market context', () => {
  for (const values of [
    { size: '16oz', variationId: 'VSZHBA37GKBBUNT5ESKGGBW2' },
    { size: ['16oz', '64oz'] }, { variant: ['16oz','16oz'] },
    { price: '47.96', priceCents: '1199' }, { price: ['11.99', '47.96'] },
    { size:'64/oz', price:'47.96' }, { price: '1e2' }, { price: '11.999' }, { seenCents: '0' }, { size: '' }, { fulfillment: 'delivery' },
  ]) {
    const { query, ambiguous } = reviewed({ ...linked, ...values });
    assert.equal(ambiguous, true);
    assert.equal(query.has('size'), false);
    assert.equal(query.has('seenCents'), false);
    assert.equal(query.get('market'), 'serenbe');
  }
  const duplicate = reviewed({ ...linked, product: ['kissed-by-gods', 'calm-waters'] });
  assert.equal(duplicate.query.has('product'), false);
  assert.equal(duplicate.query.get('market'), 'serenbe');
  assert.equal(reviewed({ ...linked, marketId: 'dunwoody' }).query.has('market'), false);
  assert.equal(reviewed({ ...linked, market: ['serenbe','serenbe'] }).query.has('market'), false);
});

test('stale prices, unavailable markets and other methods can only start a question', () => {
  assert.equal(reviewed({ ...linked, priceCents: '999' }).query.get('seenCents'), '999');
  assert.equal(reviewed({ ...linked, market: 'dunwoody' }).marketUnavailable, true);
  assert.equal(reviewed({ ...linked, market: 'unknown' }).marketUnavailable, true);
  assert.equal(reviewed({ product: 'herbal-vibe', fulfillment: 'delivery' }).query.get('fulfillment'), 'delivery');
  assert.equal(reviewed({ ...linked, fulfillment: 'unknown' }).ambiguous, true);
});

test('a product-only cart cannot mix option IDs, sizes or prices', () => {
  const option = { id:'small', name:'16 oz', price:11.99, stock:1, inventoryVerified:true };
  const row = { checkoutReady:true, inventoryVerified:true,stock:1, variations:[option], variationId:'small', priceCents:1199, size:'16oz' };
  assert.equal(hasOneMarketOption(row),true);
  for (const override of [{checkoutReady:false},{variations:[]},{inventoryVerified:false},{slug:'herbal-vibe'},
    {variations:[{...option,stock:0}]},{variations:[{...option,isDeleted:true}]},{variations:[{...option,inventoryVerified:false}]},{variationId:'large'},{catalogObjectId:'large'},
    {size:'64 oz'},{priceCents:4796},{price:47.96},{variations:[option,{...option,id:'large'}]},
    {variations:[{...option,price:47.96}]},{variations:[{...option,available:false}]}]) {
    assert.equal(hasOneMarketOption({...row,...override}),false);
  }
});

test('a reviewed Square parent and its option resolve together across link aliases', () => {
  const query = reviewed({product:'OAMZ3IUIU75QRNH7WJETSPX6',marketLocationId:'serenbe',
    variationId:'VSZHBA37GKBBUNT5ESKGGBW2',price:'47.96'}).query;
  assert.equal(query.get('product'),'kissed-by-gods');
  assert.equal(query.get('market'),'serenbe');
  assert.equal(query.get('size'),'64 oz');
  assert.equal(query.get('seenCents'),'4796');
  assert.equal(reviewed({...linked,variantLabel:'64oz'}).query.get('size'),'64oz');
  assert.equal(reviewed({...linked,variationId:'H2DTZPLPJRMKYZIOAUWENWIR',size:'64oz'}).ambiguous,true);
});

test('market choice keeps the displayed card quote without silently selecting a pickup', () => {
  const card = withMarketQuote('/preorder?product=gracious-roots',11.99,'16oz');
  const request = preorderEntryReview(Object.fromEntries(new URL(card,'https://example.invalid').searchParams));
  assert.ok(request);
  const question = request.choices.find(item=>item.id==='serenbe');
  assert.ok(question);
  const fields = new URL(question.href,'https://example.invalid').searchParams;
  assert.equal(fields.get('product'),'gracious-roots');
  assert.equal(fields.get('market'),'serenbe');
  assert.equal(fields.get('size'),'16oz');
  assert.equal(fields.get('seenCents'),'1199');
  assert.deepEqual(preorderEntryReview({product:'gracious-roots',fulfillment:'delivery',size:'16oz'})?.choices,[]);
  assert.deepEqual(preorderEntryReview({product:'gracious-roots',size:['16oz','64oz']})?.choices,[]);
});
