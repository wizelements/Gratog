import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { saveWeeklyMenu, listWeeklyMenus, changeWeeklyPublication, normalizeWeekDates } from '../lib/menus/turso-maintenance.mjs';
import { readCurrentWeeklyMenu } from '../lib/menus/current-turso.mjs';
import { publicMenus } from '../lib/menus/published-menus.mjs';

const products = [{ id: 'calm-waters', slug: 'calm-waters', name: 'Calm Waters' }, { id: 'melon-rita', slug: 'melon-rita', name: 'Melon Rita' }];
const input = { title: 'Weekly flavors', description: '', imageUrl: 'https://example.invalid/menu.png', thumbnailUrl: '', canvaUrl: '', printUrl: '', marketId: '',
  weekStart: '2026-12-21', weekEnd: '2026-12-27', linkedProducts: ['calm-waters', 'melon-rita'], seasonalTags: [] };
const now = new Date('2026-12-22T18:00:00Z');
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'weekly-menu-test-'));
  const db = createClient({ url: `file:${join(dir, 'menus.db')}` });
  await db.execute('CREATE TABLE markets (id TEXT PRIMARY KEY, name TEXT, slug TEXT, active INTEGER)');
  await db.executeMultiple(await readFile(new URL('../db/migrations/0031_weekly_menu_model.sql', import.meta.url), 'utf8'));
  return { db, dir };
}
test('draft creation, explicit publish, unpublish, edit and archive preserve history', async () => {
  const { db, dir } = await setup();
  try {
    const first = await saveWeeklyMenu(db, input, products, 'admin-1');
    assert.equal(first.isActive, false);
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'none');
    const published = await changeWeeklyPublication(db, first.id, first.updatedAt, 'publish', products, 'admin-1', now);
    assert.equal(published.isActive, true);
    assert.deepEqual((await readCurrentWeeklyMenu(db, now)).menu.productRefs, input.linkedProducts);
    const publicResult = await publicMenus(db, products, [], false, now);
    assert.equal(publicResult.length, 1);
    assert.deepEqual(publicResult[0].linkedProducts, input.linkedProducts);
    await assert.rejects(saveWeeklyMenu(db, input, products, 'admin-1', first.id, published.updatedAt), /UNPUBLISH_BEFORE_EDIT/);
    const hidden = await changeWeeklyPublication(db, first.id, published.updatedAt, 'unpublish', products, 'admin-1', now);
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'none');
    await assert.rejects(saveWeeklyMenu(db, input, products, 'admin-1', first.id, first.updatedAt), /MENU_VERSION_CONFLICT/);
    const edited = await saveWeeklyMenu(db, { ...input, title: 'Edited weekly flavors' }, products, 'admin-1', first.id, hidden.updatedAt);
    const archived = await changeWeeklyPublication(db, first.id, edited.updatedAt, 'archive', products, 'admin-1', now);
    assert.equal(archived.isArchived, true);
    assert.equal((await listWeeklyMenus(db)).length, 1);
    assert.equal(Number((await db.execute('SELECT COUNT(*) AS n FROM menu_operations')).rows[0].n), 5);
  } finally { db.close(); await rm(dir, { recursive: true, force: true }); }
});
test('rejects stale weeks, empty or unknown products and conflicting publication', async () => {
  const { db, dir } = await setup();
  try {
    await assert.rejects(saveWeeklyMenu(db, { ...input, linkedProducts: [] }, products, 'admin-1'), /SELECT_PRODUCTS/);
    await assert.rejects(saveWeeklyMenu(db, { ...input, linkedProducts: ['missing'] }, products, 'admin-1'), /INVALID_PRODUCT_SELECTION/);
    const retired = { id:'peach-lemonade', slug:'peach-lemonade', weeklyStatus:'active', inventoryStatus:'in_stock' };
    await assert.rejects(saveWeeklyMenu(db, { ...input, linkedProducts:[retired.id] }, [...products, retired], 'admin-1'), /INVALID_PRODUCT_SELECTION/);
    await assert.rejects(saveWeeklyMenu(db, { ...input, marketId: 'missing-market' }, products, 'admin-1'), /MARKET_NOT_AVAILABLE/);
    const a = await saveWeeklyMenu(db, input, products, 'admin-1');
    const b = await saveWeeklyMenu(db, input, products, 'admin-1');
    await db.execute({ sql: 'UPDATE menus SET week_start=? WHERE id=?', args: ['not-a-date', b.id] });
    await assert.rejects(changeWeeklyPublication(db, b.id, b.updatedAt, 'publish', products, 'admin-1', now), /INVALID_WEEK_DATE/);
    await db.execute({ sql: 'UPDATE menus SET week_start=? WHERE id=?', args: ['2026-12-21T05:00:00.000Z', b.id] });
    await assert.rejects(changeWeeklyPublication(db, a.id, a.updatedAt, 'publish', products, 'admin-1', new Date('2027-01-04T18:00:00Z')), /MENU_NOT_CURRENT_WEEK/);
    await changeWeeklyPublication(db, a.id, a.updatedAt, 'publish', products, 'admin-1', now);
    await assert.rejects(changeWeeklyPublication(db, b.id, b.updatedAt, 'publish', products, 'admin-1', now), /UNPUBLISH_OTHER_MENU_FIRST/);
    assert.equal(Number((await db.execute('SELECT COUNT(*) n FROM menus WHERE active=1')).rows[0].n), 1);
  } finally { db.close(); await rm(dir, { recursive: true, force: true }); }
});
test('audit failure rolls back the draft and selection', async () => {
  const { db, dir } = await setup();
  try {
    await db.execute('DROP TABLE menu_operations');
    await assert.rejects(saveWeeklyMenu(db, input, products, 'admin-1'));
    assert.equal(Number((await db.execute('SELECT COUNT(*) n FROM menus')).rows[0].n), 0);
    assert.equal(Number((await db.execute('SELECT COUNT(*) n FROM menu_products')).rows[0].n), 0);
  } finally { db.close(); await rm(dir, { recursive: true, force: true }); }
});
test('simultaneous publish attempts cannot create two active menus', async () => {
  const { db, dir } = await setup();
  const other = createClient({ url: `file:${join(dir, 'menus.db')}` });
  try {
    const a = await saveWeeklyMenu(db, input, products, 'admin-1');
    const b = await saveWeeklyMenu(db, input, products, 'admin-1');
    const attempts = await Promise.allSettled([
      changeWeeklyPublication(db, a.id, a.updatedAt, 'publish', products, 'admin-1', now),
      changeWeeklyPublication(other, b.id, b.updatedAt, 'publish', products, 'admin-2', now),
    ]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(Number((await db.execute('SELECT COUNT(*) AS n FROM menus WHERE active=1')).rows[0].n), 1);
  } finally { other.close(); db.close(); await rm(dir, { recursive: true, force: true }); }
});
test('opaque market IDs resolve by exact slug; a mismatched market can always be unpublished', async () => {
  const { db, dir } = await setup();
  try {
    await db.execute({ sql: 'INSERT INTO markets(id,name,slug,active) VALUES(?,?,?,1)', args: ['legacy-market-id', 'Serenbe Farmers Market', 'serenbe'] });
    const draft = await saveWeeklyMenu(db, { ...input, marketId: 'legacy-market-id' }, products, 'admin-1');
    await assert.rejects(changeWeeklyPublication(db, draft.id, draft.updatedAt, 'publish', products, 'admin-1', now, ['different-market']), /MARKET_MAPPING_UNVERIFIED/);
    const active = await changeWeeklyPublication(db, draft.id, draft.updatedAt, 'publish', products, 'admin-1', now, ['serenbe']);
    const selected = await readCurrentWeeklyMenu(db, now);
    assert.equal(selected.menu.marketId, 'legacy-market-id');
    assert.equal(selected.menu.marketSlug, 'serenbe');
    await db.execute("INSERT INTO markets(id,name,slug,active) VALUES('duplicate-market-id','Duplicate','serenbe',1)");
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'invalid');
    await db.execute("DELETE FROM markets WHERE id='duplicate-market-id'");
    await db.execute("UPDATE markets SET active=0 WHERE id='legacy-market-id'");
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'invalid');
    const hidden = await changeWeeklyPublication(db, active.id, active.updatedAt, 'unpublish', products, 'admin-1', now, []);
    assert.equal(hidden.isActive, false);
    await db.execute('PRAGMA foreign_keys=OFF');
    await db.execute({ sql: 'UPDATE menus SET active=1, market_id=? WHERE id=?', args: ['unknown-legacy-id', active.id] });
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'invalid');
    const unpublishedUnknown = await changeWeeklyPublication(db, active.id, hidden.updatedAt, 'unpublish', products, 'admin-1', now, []);
    assert.equal(unpublishedUnknown.isActive, false);
  } finally { db.close(); await rm(dir, { recursive: true, force: true }); }
});
test('week dates use New York DST and reject unrelated day ranges', () => {
  assert.deepEqual(normalizeWeekDates('2026-12-21', '2026-12-27'), { weekStart: '2026-12-21T05:00:00.000Z', weekEnd: '2026-12-28T04:59:59.999Z' });
  assert.deepEqual(normalizeWeekDates('2026-03-02', '2026-03-08'), { weekStart: '2026-03-02T05:00:00.000Z', weekEnd: '2026-03-09T03:59:59.999Z' });
  assert.throws(() => normalizeWeekDates('2026-12-22', '2026-12-28'), /WEEK_MUST_BE_MONDAY_TO_SUNDAY/);
});

test('public archives hide unpublished drafts and edited versions while preserving approved history', async () => {
  const { db, dir } = await setup();
  try {
    const privateDraft = await saveWeeklyMenu(db, { ...input, title: 'Never published' }, products, 'admin-1');
    await changeWeeklyPublication(db, privateDraft.id, privateDraft.updatedAt, 'archive', products, 'admin-1', now);
    assert.deepEqual(await publicMenus(db, products, [], true, now), []);
    const draft = await saveWeeklyMenu(db, input, products, 'admin-1');
    const published = await changeWeeklyPublication(db, draft.id, draft.updatedAt, 'publish', products, 'admin-1', now);
    const inactive = await changeWeeklyPublication(db, draft.id, published.updatedAt, 'unpublish', products, 'admin-1', now);
    const archived = await changeWeeklyPublication(db, draft.id, inactive.updatedAt, 'archive', products, 'admin-1', now);
    const history = await publicMenus(db, products, [], true, now);
    assert.deepEqual(history.map(entry => entry.id), [draft.id]);
    assert.equal(history[0].isArchived, true);
    assert.deepEqual(await publicMenus(db, products, [], false, now), []);
    await assert.rejects(saveWeeklyMenu(db, input, products, 'admin-1', draft.id, archived.updatedAt), /RESTORE_BEFORE_EDIT/);
    const restored = await changeWeeklyPublication(db, draft.id, archived.updatedAt, 'restore', products, 'admin-1', now);
    const edited = await saveWeeklyMenu(db, { ...input, linkedProducts: ['melon-rita'] }, products, 'admin-1', draft.id, restored.updatedAt);
    await changeWeeklyPublication(db, draft.id, edited.updatedAt, 'archive', products, 'admin-1', now);
    assert.deepEqual(await publicMenus(db, products, [], true, now), []);
    assert.equal((await listWeeklyMenus(db)).length, 2);
  } finally { db.close(); await rm(dir, { recursive: true, force: true }); }
});

test('editable design URLs and audit data stay in the operator view', async () => {
  const { db, dir } = await setup();
  try {
    const design = 'https://example.invalid/private-source';
    const draft = await saveWeeklyMenu(db, { ...input, canvaUrl: design, printUrl:'https://example.invalid/public-file' }, products, 'admin-1');
    const active = await changeWeeklyPublication(db, draft.id, draft.updatedAt, 'publish', products, 'admin-1', now);
    const [published] = await publicMenus(db, products, [], false, now);
    assert.equal(published.printUrl, 'https://example.invalid/public-file');
    assert.equal(Object.hasOwn(published, 'canvaUrl'), false);
    assert.equal(JSON.stringify(published).includes(design), false);
    const hidden = await changeWeeklyPublication(db, draft.id, active.updatedAt, 'unpublish', products, 'admin-1', now);
    await changeWeeklyPublication(db, draft.id, hidden.updatedAt, 'archive', products, 'admin-1', now);
    const [archived] = await publicMenus(db, products, [], true, now);
    assert.equal(JSON.stringify(archived).includes(design), false);
    assert.equal(JSON.stringify(archived).includes('admin-1'), false);
    assert.equal((await listWeeklyMenus(db))[0].canvaUrl, design);
  } finally { db.close(); await rm(dir, { recursive: true, force: true }); }
});
