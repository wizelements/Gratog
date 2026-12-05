/**
 * Read-only, location-scoped Square inventory. Never infer a count from the
 * catalog, seed stock from a constant, or interpret unreported stock as zero.
 */
const MAX_PAGE_COUNT = 40;
const MAX_VARIATIONS_PER_BATCH = 1000;
const API_VERSION = '2026-09-16';

// Normalize RFC 3339 offsets before comparing. Preserve up to nanoseconds:
// Date.parse alone loses the precision present in Square count timestamps.
function countTimestamp(value) {
  if (typeof value !== 'string') return null;
  const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts || parts[4] === '-00:00') return null; // Unknown offset.
  const [, date, time, fraction = '', zone] = parts;
  const local = `${date}T${time}`;
  const localMs = Date.parse(local + 'Z');
  // Date.parse silently rolls some invalid dates into the following month.
  if (!Number.isFinite(localMs) || new Date(localMs).toISOString().slice(0, 19) !== local) return null;
  if (zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59)) return null;
  const utcMs = Date.parse(local + zone);
  if (!Number.isFinite(utcMs)) return null;
  const utc = new Date(utcMs).toISOString();
  if (utc.length !== 24) return null; // Keep comparable four-digit UTC years.
  return utc.slice(0, 19) + '.' + fraction.padEnd(9, '0') + 'Z';
}

function reduceCount(prior, item) {
  const calculatedAt = countTimestamp(item.calculated_at);
  // Without a timestamp this row cannot be ordered, even against a valid row.
  // Quarantine this variation for the entire read; do not guess which is newer.
  if (!calculatedAt || prior?.calculatedAt === null) {
    return { quantity: null, countStatus: 'invalid', calculatedAt: null };
  }
  if (prior && calculatedAt < prior.calculatedAt) return prior;
  const raw = item.quantity;
  // Bottled units must be whole. Square's documented decimal string permits
  // zero fractional digits; reject coercions such as null, booleans or hex.
  const amount = typeof raw === 'string' && raw.length <= 26 && /^-?\d+(?:\.0{1,5})?$/.test(raw)
    ? Number(raw) : NaN;
  const valid = Number.isSafeInteger(amount) &&
    (item.catalog_object_type === undefined || item.catalog_object_type === 'ITEM_VARIATION');
  const candidate = {
    quantity: valid ? Math.max(0, amount) : null,
    countStatus: !valid ? 'invalid' : amount < 0 ? 'negative_on_hand' : 'reported',
    calculatedAt,
  };
  if (prior && calculatedAt === prior.calculatedAt &&
      (prior.quantity !== candidate.quantity || prior.countStatus !== candidate.countStatus)) {
    // A duplicate must agree. Replays cannot resolve a conflicting observation;
    // only a strictly newer count (or a new complete read) can supersede it.
    return { quantity: null, countStatus: 'conflict', calculatedAt };
  }
  return candidate;
}

export async function readSquareLiveInventory(variationIds, options = {}) {
  const env = options.env || process.env;
  const token = String(options.token || env.SQUARE_ACCESS_TOKEN || '').trim();
  const locationId = String(options.locationId || env.SQUARE_LOCATION_ID || '').trim();
  const environment = options.environment || env.SQUARE_ENVIRONMENT;
  const fetcher = options.fetcher || fetch;
  if (!token || !locationId || !['production', 'sandbox'].includes(environment)) {
    throw new Error('SQUARE_INVENTORY_CONFIGURATION_REQUIRED');
  }
  const uniqueIds = [...new Set((variationIds || []).filter(id =>
    typeof id === 'string' && id.length > 0))];
  const counts = new Map();
  const base = environment === 'production'
    ? 'https://connect.squareup.com'
    : 'https://connect.squareupsandbox.com';

  for (let offset = 0; offset < uniqueIds.length; offset += MAX_VARIATIONS_PER_BATCH) {
    const group = uniqueIds.slice(offset, offset + MAX_VARIATIONS_PER_BATCH);
    const groupSet = new Set(group);
    const cursors = new Set();
    let cursor = null;
    for (let page = 0; page < MAX_PAGE_COUNT; page++) {
      const response = await fetcher(base + '/v2/inventory/counts/batch-retrieve', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token,
          'Square-Version': API_VERSION, 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalog_object_ids: group, location_ids: [locationId],
          states: ['IN_STOCK'], limit: 1000, ...(cursor ? { cursor } : {}) }),
        cache: 'no-store',
        redirect: 'error',
      });
      if (!response.ok) throw new Error('SQUARE_INVENTORY_READ_FAILED');
      const pageData = await response.json();
      if (!pageData || typeof pageData !== 'object' || Array.isArray(pageData) ||
          (pageData.counts !== undefined && !Array.isArray(pageData.counts)) ||
          (pageData.errors !== undefined && !Array.isArray(pageData.errors))) {
        throw new Error('SQUARE_INVENTORY_RESPONSE_INVALID');
      }
      if (pageData.errors?.length) throw new Error('SQUARE_INVENTORY_READ_FAILED');
      if (pageData.cursor != null && typeof pageData.cursor !== 'string') {
        throw new Error('SQUARE_INVENTORY_PAGINATION_FAILED');
      }
      for (const item of pageData.counts || []) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw new Error('SQUARE_INVENTORY_RESPONSE_INVALID');
        }
        if (!groupSet.has(item.catalog_object_id) ||
            item.location_id !== locationId || item.state !== 'IN_STOCK') continue;
        counts.set(item.catalog_object_id, reduceCount(counts.get(item.catalog_object_id), item));
      }
      cursor = pageData.cursor || null;
      if (!cursor) break;
      if (cursors.has(cursor) || page === MAX_PAGE_COUNT - 1) {
        throw new Error('SQUARE_INVENTORY_PAGINATION_FAILED');
      }
      cursors.add(cursor);
    }
  }
  return counts;
}

export function inventoryForVariation(counts, variation) {
  if (!variation?.id || variation.itemVariationData?.trackInventory === false) {
    return { quantity: null, countStatus: 'unknown' };
  }
  const count = counts.get(variation.id);
  return count
    ? { quantity: count.quantity, countStatus: count.countStatus || 'reported', calculatedAt: count.calculatedAt }
    : { quantity: null, countStatus: 'unknown' };
}
