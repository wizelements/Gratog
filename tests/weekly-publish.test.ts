import { describe, expect, it, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eligibleWeeklyPicks } from '@/lib/menus/weekly-catalog';
import { editableWeeks, nextWeeklyState, publication, WeeklyConflict } from '@/lib/menus/weekly-publish';
import { lineMatches, weeklySelection, type WeeklyState } from '@/lib/menus/weekly-policy';

const now = new Date('2026-03-08T20:00:00Z');
const [current, next] = editableWeeks(now);
const item = { id: 'A'.repeat(24), variationId: 'B'.repeat(24), slug: 'orchard', name: 'Orchard',
  image: '/images/orchard.webp', priceCents: 1200, location: 'MARKET' };
const row = { ...item, squareId: item.id, squarePresentAtAllLocations: true, price: 12,
  variations: [{ id: item.variationId, priceCents: 1200 }] };
const product = { ...row, inStock: true, inventoryVerified: true, checkoutReady: true, currentStock: 1 };
const state: WeeklyState = { _id: 'weekly', revision: 0, managed: [], weeks: [] };
const request = { revision: 0, items: [item], start: current.start, requestId: randomUUID(), confirmed: true as const };
afterEach(() => vi.unstubAllEnvs());

describe('weekly rotation', () => {
  it('advances at local midnight through both DST weekends', () => {
    expect(next.start).toBe('2026-03-09T04:00:00.000Z');
    expect(editableWeeks(new Date('2026-03-09T03:59:59.999Z'))[0]).toEqual(current);
    expect(editableWeeks(new Date(next.start))[0]).toEqual(next);
    expect(editableWeeks(new Date('2026-11-02T04:59:59.999Z'))[1].start).toBe('2026-11-02T05:00:00.000Z');
  });
  it('never resurrects an expired or removed product and preserves regular listings', () => {
    vi.stubEnv('SQUARE_LOCATION_ID', item.location);
    const live = nextWeeklyState(state, request, [item], now);
    expect(weeklySelection(live, item, current.start)).toEqual(item);
    expect(weeklySelection(live, item, next.start)).toBeNull();
    expect(weeklySelection(live, { id: 'other' }, current.start)).toBeUndefined();
    expect(weeklySelection(live, { ...item, id: 'other' }, current.start)).toBeNull();
    expect(lineMatches(item, { ...item, priceCents: 1 })).toBe(false);
    expect(lineMatches(item, { ...item, catalogObjectId: 'OTHER' })).toBe(false);
    expect(weeklySelection(nextWeeklyState(live, { ...request, items: [], revision: 1 }, [], now), item, current.start)).toBeNull();
    vi.stubEnv('SQUARE_LOCATION_ID', 'OTHER');
    expect(weeklySelection(live, item, current.start)).toBeNull();
  });
  it('holds 06 by name, legacy IDs and slug without substituting another flavor', () => {
    for (const line of [{ name: 'Strawberry Bliss' }, { id: 'KZXEV24XZ2UCQUJ64BH7ZUJP' },
      { variationId: 'HYODQWXIJJVAPRIZ66SVUYE5' }, { slug: 'strawberry-bliss' }])
      expect(weeklySelection(state, line, current.start)).toBeNull();
    expect(weeklySelection(state, { slug: 'strawberry-rhubarb' }, current.start)).toBeUndefined();
    expect(weeklySelection(state, { slug: 'pineapple-basil' }, current.start)).toBeUndefined();
  });
  it('does not change eligibility before a scheduled debut', () => {
    const future = nextWeeklyState(state, { ...request, start: next.start }, [item], now);
    expect(weeklySelection(future, item, current.start)).toBeUndefined();
  });
  it('refuses invalid input, stale edits, changed terms and duplicate IDs', () => {
    expect(publication.safeParse(request).success).toBe(true);
    expect(publication.safeParse({ ...request, confirmed: false }).success).toBe(false);
    for (const diff of [{ revision: 4 }, { items: [item, item] }, { start: '2025-01-01' },
      { items: [{ ...item, image: '/images/other.webp' }] }, { items: [{...item, priceCents: 500}] }]) {
      expect(() => nextWeeklyState(state, { ...request, ...diff }, [item], now)).toThrow(WeeklyConflict);
    }
  });
  it('quarantines nested duplicates, unknown counts, location conflicts and unapproved products', () => {
    expect(eligibleWeeklyPicks([row], [product], item.location)).toEqual([item]);
    for (const extra of [{ squareData: { variationId: item.variationId } }, { variations: [{ id: item.variationId }] },
      { squareData: { catalogObjectId: item.id } }, { slug: item.slug }]) {
      expect(eligibleWeeklyPicks([row, extra], [product], item.location)).toEqual([]);
    }
    for (const extra of [{ inventoryVerified: false }, { currentStock: 1.5 }, { currentStock: null }, { price: 7 }]) {
      expect(eligibleWeeklyPicks([row], [{ ...product, ...extra }], item.location)).toEqual([]);
    }
    for (const extra of [{ isArchived: true }, { name: 'Strawberry Bliss' }, { squareAbsentAtLocationIds: [item.location] },
      { squareData: { variationId: 'OTHER' } }, { variations: [] }]) {
      expect(eligibleWeeklyPicks([{ ...row, ...extra }], [product], item.location)).toEqual([]);
    }
  });
});

it('never returns stale catalog or saved product HTML on network failure', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const worker = readFileSync('public/sw.js', 'utf8');
  const cache = vi.fn();
  const scope = { self: { addEventListener() {} }, URL, Response, Headers, console: { log() {} },
    caches: { match: cache }, fetch: () => Promise.reject(new Error('offline')), setTimeout: () => 0 };
  const { networkFirstStrategy, shouldBypassApiCache } = runInNewContext(
    worker + '\n;({ networkFirstStrategy, shouldBypassApiCache })', scope);
  for (const path of ['/weekly-menu', '/catalog', '/product/orchard']) {
    const response = await networkFirstStrategy({ url: 'https://example.invalid' + path });
    expect(response.status).toBe(503);
  }
  expect(cache).not.toHaveBeenCalled();
  expect(shouldBypassApiCache('/api/storefront/catalog')).toBe(true);
});
