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
    assert.match(market, /\{SERENBE_PICKUP\}/);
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
  const hours = '{SERENBE_PICKUP}';
  const policy = src('data/serenbe-pickup.ts');
  assert.match(policy, /every Saturday, 9:00 AM – 12:00 PM Eastern, unless the market or our team has a scheduling conflict/);
  assert.match(policy, /Confirm your pickup date and meeting point with us before traveling/);
  assert.doesNotMatch(policy, /10950|Hutcheson Ferry|Next:|new Date|[0-9]{4}-[0-9]{2}-[0-9]{2}/);
  for (const page of ['app/markets/page.tsx', 'app/order-request/page.tsx', 'app/preorder/PreorderClientPage.tsx', 'app/m/[market]/page.tsx', 'components/weekly-menu/WeeklyMenuPage.tsx']) {
    assert.ok(src(page).includes("from '@/data/serenbe-pickup'"), page);
    assert.equal(src(page).split('SERENBE_PICKUP').length, 3, page);
  }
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
