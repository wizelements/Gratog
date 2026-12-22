import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

test('retired public reviews do not fetch a deleted API or offer fake rating controls', () => {
  const product = src('app/product/[slug]/ProductDetailClient.jsx');
  for (const retired of ['/api/reviews', '<ProductReviews', 'reviewSummary', 'aggregateRating', 'value="reviews"']) {
    assert.equal(product.includes(retired), false, `obsolete public review reference: ${retired}`);
  }
  assert.match(product, /<TabsTrigger value="ingredients">Ingredients<\/TabsTrigger>/);
});

test('market day label uses a stable initial hydration render', () => {
  const market = src('app/markets/page.tsx');
  if (market.includes('data-market-status="inquiry-only"')) {
    // Static pickup guidance must not be replaced by a calculated visit after hydration.
    assert.match(market, /Our next pickup date, time and address are unconfirmed\./);
    assert.doesNotMatch(market, /nextMarketLabel|getNextMarketLabel|Next:|new Date\(|Date\.now\(|\/api\/markets|getActiveMarketPickups|dayOfWeek|recurrence/i);
    return;
  }
  assert.match(market, /useState\('Schedule updating'\)/);
  assert.match(market, /useEffect\(\(\) => \{\s*setNextMarketLabel\(getNextMarketLabel\(market\)\)/);
  assert.match(market, /Next: \{nextMarketLabel\}/);
  assert.doesNotMatch(market, /Next: \{getNextMarketLabel\(market\)\}/);
});

test('Serenbe offers an editable pickup inquiry without announcing an event', () => {
  const market = src('app/markets/page.tsx');
  assert.match(market, /data-market-status="inquiry-only"/);
  assert.match(market, /const pickupInquiry = marketContactHref\(null, 'serenbe'\)/);
  assert.match(market, /href=\{pickupInquiry\}>Ask about Serenbe pickup<\/Link>/);
  const hours = 'Regular market hours, 9:00 AM – 12:00 PM. Confirm our next visit and pickup location before traveling.';
  assert.match(market, /<aside aria-labelledby="serenbe-hours"[\s\S]*?>Serenbe Farmers Market<\/h2>/);
  assert.equal(market.split(hours).length, 2, 'One clearly qualified regular-hours reference');
  const other = market.replace(hours, '');
  assert.doesNotMatch(other, /10950|Hutcheson Ferry|mapsUrl|maps\.|\/maps\b|directions|parkingNotes|addressLine|calendar|reminders?|RetentionForm|\/preorder\b/i);
  assert.doesNotMatch(other, /\b(?:today|tomorrow|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)s?\b(?!’s favorites)|\b\d{4}-\d\d-\d\d\b|\b\d{1,2}:\d\d\b/i);
});

test('critical product and fulfillment page wrappers expose a main landmark', () => {
  for (const page of ['app/product/[slug]/page.jsx', 'app/catalog/page.js', 'app/checkout/page.tsx',
    'app/preorder/page.tsx', 'app/policies/page.js', 'app/contact/page.js']) {
    assert.match(src(page), /<main\b/, `${page} missing main`);
    assert.match(src(page), /<\/main>/, `${page} missing close main`);
  }
});
