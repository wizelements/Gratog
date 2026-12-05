// Run without provider credentials or dependencies: node --test tests/release/square-inventory-readback.node.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readSquareLiveInventory, inventoryForVariation } from '../../lib/square-live-inventory.js';
import { validateVariationStockForCheckout } from '../../lib/square/canonical-variation.ts';

const env = { SQUARE_ENVIRONMENT: 'sandbox', SQUARE_ACCESS_TOKEN: 'fixture-only', SQUARE_LOCATION_ID: 'LOCATION' };
const row = (overrides = {}) => ({
  catalog_object_id: 'VARIATION', catalog_object_type: 'ITEM_VARIATION',
  location_id: 'LOCATION', state: 'IN_STOCK', quantity: '1',
  calculated_at: '2026-12-05T10:00:00Z', ...overrides,
});
const fixtures = JSON.parse(readFileSync(new URL('../fixtures/square/inventory-readback.json', import.meta.url)));
function permutations(rows) {
  return rows.length < 2 ? [rows] : rows.flatMap((r, i) =>
    permutations(rows.filter((_, index) => index !== i)).map(rest => [r, ...rest]));
}
async function readPages(pages, ids = ['VARIATION']) {
  const calls = [];
  const counts = await readSquareLiveInventory(ids, { env, fetcher: async (url, options) => {
    calls.push({ url, ...options, body: JSON.parse(options.body) });
    assert.ok(calls.length <= pages.length, 'unexpected provider request');
    return { ok: true, json: async () => pages[calls.length - 1] };
  } });
  return { counts, calls };
}

for (const fixture of fixtures.cases) {
  test(fixture.name + ' across permutations, pagination and replay', async () => {
    for (const ordering of permutations(fixture.rows)) {
      const rows = ordering.map(value => row(value));
      for (const pages of [
        [{ counts: rows }],
        rows.map((value, i) => ({ counts: [value, value], ...(i < rows.length - 1 ? { cursor: 'PAGE_' + i } : {}) })),
      ]) {
        const { counts } = await readPages(pages);
        assert.deepEqual(counts.get('VARIATION'), fixture.expected);
        const admission = validateVariationStockForCheckout([
          { catalogObjectId: 'VARIATION', quantity: '1', priceCents: 1199, name: 'Fixture' },
        ], counts);
        assert.equal(admission.valid, false, 'unsafe or sold-out count admitted to checkout');
      }
    }
  });
}

test('same-instant same-quantity replay is idempotent, including whole decimal units', async () => {
  const { counts } = await readPages([{ counts: [row(), row({ quantity: '1.00000', calculated_at: '2026-12-05T05:00:00-05:00' }), row()] }]);
  assert.deepEqual(counts.get('VARIATION'), { quantity: 1, countStatus: 'reported', calculatedAt: '2026-12-05T10:00:00.000000000Z' });
});

test('malformed, fractional and unsafe quantities never become reported inventory', async () => {
  for (const quantity of [undefined, null, false, true, [], {}, 1, '', ' ', '0x10', '1e2', '+1', '1.5', '9007199254740992', '1.000001']) {
    const { counts } = await readPages([{ counts: [row({ quantity })] }]);
    assert.deepEqual(inventoryForVariation(counts, { id: 'VARIATION' }), {
      quantity: null, countStatus: 'invalid', calculatedAt: '2026-12-05T10:00:00.000000000Z',
    }, 'must quarantine ' + JSON.stringify(quantity));
  }
});

test('invalid or ambiguous timestamps never authorize stock', async () => {
  for (const calculated_at of [undefined, null, '', '2026-12-05', '2026-02-30T10:00:00Z', '2026-12-05T25:00:00Z', '2026-12-05T10:00:00', '2026-12-05T10:00:00-00:00', '2026-12-05T10:00:00+25:00', '2026-12-05T10:00:00.1234567891Z']) {
    const { counts } = await readPages([{ counts: [row({ calculated_at })] }]);
    assert.deepEqual(counts.get('VARIATION'), { quantity: null, countStatus: 'invalid', calculatedAt: null });
  }
});

test('a new invalid count cannot fall back to an older positive one', async () => {
  for (const rows of permutations([row(), row({ quantity: null, calculated_at: '2026-12-05T10:01:00Z' })])) {
    const { counts } = await readPages([{ counts: rows }]);
    assert.equal(counts.get('VARIATION').countStatus, 'invalid');
    assert.equal(counts.get('VARIATION').quantity, null);
  }
});

test('scopes IDs, state, location and canonical object type without blending stock', async () => {
  const { counts, calls } = await readPages([{ counts: [
    row({ quantity: '-6' }), row({ catalog_object_id: 'UNREQUESTED', quantity: '999' }),
    row({ location_id: 'ELSEWHERE', quantity: '999' }), row({ state: 'SOLD', quantity: '999' }),
    row({ catalog_object_id: 'PARENT', catalog_object_type: 'ITEM', quantity: '999' }),
  ] }], ['VARIATION', 'PARENT', 'MISSING', 'VARIATION']);
  assert.equal(counts.get('VARIATION').countStatus, 'negative_on_hand');
  assert.equal(counts.get('VARIATION').quantity, 0);
  assert.equal(counts.get('PARENT').countStatus, 'invalid');
  assert.equal(counts.has('UNREQUESTED'), false);
  assert.deepEqual(inventoryForVariation(counts, { id: 'MISSING' }), { quantity: null, countStatus: 'unknown' });
  assert.equal(inventoryForVariation(counts, { id: 'VARIATION', itemVariationData: { trackInventory: false } }).quantity, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://connect.squareupsandbox.com/v2/inventory/counts/batch-retrieve');
  assert.equal(calls[0].method, 'POST'); // Square's read-only inventory API.
  assert.equal(calls[0].cache, 'no-store');
  assert.equal(calls[0].redirect, 'error');
  assert.deepEqual(calls[0].body.location_ids, ['LOCATION']);
  assert.deepEqual(calls[0].body.states, ['IN_STOCK']);
});

test('fresh read may report an old unchanged count, and empty response remains unknown', async () => {
  const { counts } = await readPages([{ counts: [row({ calculated_at: '2020-01-01T00:00:00Z' })] }]);
  assert.equal(counts.get('VARIATION').countStatus, 'reported');
  assert.equal((await readPages([{}])).counts.size, 0);
  assert.equal((await readPages([{ counts: [] }])).counts.size, 0);
});

test('provider errors and malformed success envelopes fail closed, even after a good page', async () => {
  for (const body of [null, [], { errors: [{ code: 'INTERNAL_SERVER_ERROR' }] }, { errors: {} }, { counts: {} }, { counts: null }, { counts: [null] }, { cursor: 7 }]) {
    await assert.rejects(readPages([{ counts: [row()], cursor: 'NEXT' }, body]), /SQUARE_INVENTORY_(RESPONSE_INVALID|READ_FAILED|PAGINATION_FAILED)/);
  }
  await assert.rejects(readSquareLiveInventory(['VARIATION'], { env, fetcher: async () => ({ ok: false }) }), /SQUARE_INVENTORY_READ_FAILED/);
  await assert.rejects(readSquareLiveInventory(['VARIATION'], { env, fetcher: async () => { throw Error('network'); } }), /network/);
  await assert.rejects(readSquareLiveInventory(['VARIATION'], { env: {} }), /CONFIGURATION_REQUIRED/);
});

test('repeated cursors and page exhaustion reject instead of returning a partial catalog', async () => {
  await assert.rejects(readPages([{ counts: [row()], cursor: 'A' }, { counts: [row()], cursor: 'A' }]), /PAGINATION_FAILED/);
  await assert.rejects(readPages(Array.from({ length: 40 }, (_, i) => ({ counts: [row()], cursor: 'P' + i }))), /PAGINATION_FAILED/);
});

test('batches at provider limit, deduplicates IDs and performs no writes or fetch for empty IDs', async () => {
  const ids = Array.from({ length: 1001 }, (_, i) => 'V_' + i);
  const { calls } = await readPages([{}, {}], [...ids, ids[0]]);
  assert.deepEqual(calls.map(c => c.body.catalog_object_ids.length), [1000, 1]);
  assert.equal((await readPages([], [])).calls.length, 0);
});
