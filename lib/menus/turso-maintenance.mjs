import { randomUUID } from 'node:crypto';
import { endedBefore, unavailableWeeklyReason } from './current-turso.mjs';

export class WeeklyMenuError extends Error {
  constructor(code, status = 409) { super(code); this.code = code; this.status = status; }
}
const fail = (code, status) => { throw new WeeklyMenuError(code, status); };
const text = (value, max, required = false) => {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail('INVALID_MENU_FIELD', 422);
  return value.trim();
};
function parts(date, options) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...options }).formatToParts(date).map(p => [p.type, p.value]));
}
function localBoundary(ymd, endOfDay) {
  if (typeof ymd !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(ymd)) fail('INVALID_WEEK_DATE', 422);
  const [y, m, d] = ymd.split('-').map(Number);
  const calendar = new Date(Date.UTC(y, m - 1, d));
  if (calendar.getUTCFullYear() !== y || calendar.getUTCMonth() !== m - 1 || calendar.getUTCDate() !== d) fail('INVALID_WEEK_DATE', 422);
  const hour = endOfDay ? 23 : 0, minute = endOfDay ? 59 : 0, second = endOfDay ? 59 : 0, ms = endOfDay ? 999 : 0;
  const target = Date.UTC(y, m - 1, d, hour, minute, second, ms);
  let guess = target;
  for (let i = 0; i < 4; i++) {
    const p = parts(new Date(guess), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second), ms);
    const next = target - (asUtc - guess);
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess).toISOString();
}
export function normalizeWeekDates(start, end) {
  const a = localBoundary(start, false), b = localBoundary(end, true);
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000;
  if (days !== 6 || parts(new Date(a), { weekday: 'short' }).weekday !== 'Mon' ||
      parts(new Date(b), { weekday: 'short' }).weekday !== 'Sun') fail('WEEK_MUST_BE_MONDAY_TO_SUNDAY', 422);
  return { weekStart: a, weekEnd: b };
}
const getRows = result => result.rows;
async function project(db, row) {
  const [refs, tags] = await Promise.all([
    db.execute({ sql: 'SELECT product_id FROM menu_products WHERE menu_id=? ORDER BY position, product_id', args: [row.id] }),
    db.execute({ sql: 'SELECT tag FROM menu_tags WHERE menu_id=? ORDER BY tag', args: [row.id] }),
  ]);
  return { id: row.id, title: row.title, description: row.description || '', imageUrl: row.image_url,
    thumbnailUrl: row.thumbnail_url || '', canvaUrl: row.canva_url || '', printUrl: row.print_url || '',
    marketId: row.market_id || '', weekStart: row.week_start, weekEnd: row.week_end,
    isActive: Number(row.active) === 1, isArchived: Number(row.archived) === 1,
    linkedProducts: refs.rows.map(x => x.product_id), seasonalTags: tags.rows.map(x => x.tag),
    createdAt: row.created_at, updatedAt: row.updated_at };
}
async function byId(db, id) {
  const rows = getRows(await db.execute({ sql: 'SELECT * FROM menus WHERE id=?', args: [id] }));
  return rows.length === 1 ? project(db, rows[0]) : null;
}
export async function listWeeklyMenus(db) {
  const result = await db.execute('SELECT * FROM menus ORDER BY week_start DESC, id LIMIT 500');
  return Promise.all(result.rows.map(row => project(db, row)));
}
export async function listWeeklyMarkets(db) {
  const result = await db.execute('SELECT id, name, slug FROM markets WHERE active=1 ORDER BY name, id LIMIT 200');
  return result.rows.map(row => ({ id: row.id, name: row.name, slug: row.slug }));
}
function validateInput(input, products) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_MENU', 422);
  const range = normalizeWeekDates(input.weekStart, input.weekEnd);
  const title = text(input.title, 200, true);
  const description = text(input.description || '', 500);
  const optional = key => text(input[key] || '', 2000);
  const imageUrl = optional('imageUrl');
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) fail('INVALID_MENU_IMAGE', 422);
  for (const key of ['thumbnailUrl', 'canvaUrl', 'printUrl']) if (input[key] && !/^https?:\/\//i.test(input[key])) fail('INVALID_MENU_URL', 422);
  const refs = input.linkedProducts;
  if (!Array.isArray(refs) || refs.length < 1 || refs.length > 200) fail('SELECT_PRODUCTS', 422);
  const canonical = new Map();
  for (const p of products || []) {
    if (typeof p?.id !== 'string' || !p.id || unavailableWeeklyReason(p)) continue;
    if (canonical.has(p.id)) fail('AMBIGUOUS_PRODUCT_ID', 422);
    canonical.set(p.id, p);
  }
  if (refs.some(ref => typeof ref !== 'string' || !canonical.has(ref)) || new Set(refs).size !== refs.length) fail('INVALID_PRODUCT_SELECTION', 422);
  const tags = input.seasonalTags || [];
  if (!Array.isArray(tags) || tags.length > 8 || tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 40) || new Set(tags).size !== tags.length) fail('INVALID_TAGS', 422);
  return { title, description, imageUrl, thumbnailUrl: optional('thumbnailUrl'), canvaUrl: optional('canvaUrl'), printUrl: optional('printUrl'),
    marketId: optional('marketId'), ...range, linkedProducts: refs, seasonalTags: tags };
}
async function audit(tx, id, action, before, after, actor) {
  const result = await tx.execute({ sql: 'INSERT INTO menu_operations(id,menu_id,operation,before_json,after_json,occurred_at) VALUES(?,?,?,?,?,?)',
    args: [randomUUID(), id, action, before ? JSON.stringify(before) : null, JSON.stringify({ ...after, changedBy: actor }), new Date().toISOString()] });
  if (Number(result.rowsAffected) !== 1) fail('AUDIT_WRITE_FAILED', 503);
}
async function children(tx, id, data) {
  await tx.execute({ sql: 'DELETE FROM menu_products WHERE menu_id=?', args: [id] });
  for (const [position, ref] of data.linkedProducts.entries()) await tx.execute({ sql: 'INSERT INTO menu_products(menu_id,product_id,position) VALUES(?,?,?)', args: [id, ref, position] });
  await tx.execute({ sql: 'DELETE FROM menu_tags WHERE menu_id=?', args: [id] });
  for (const tag of data.seasonalTags) await tx.execute({ sql: 'INSERT INTO menu_tags(menu_id,tag) VALUES(?,?)', args: [id, tag] });
}
async function transaction(db, work) {
  const tx = await db.transaction('write');
  try { const result = await work(tx); await tx.commit(); return result; }
  catch (e) { try { await tx.rollback(); } catch {} throw e; }
  finally { tx.close(); }
}
export async function saveWeeklyMenu(db, input, products, actor, id = null, expectedUpdatedAt = null) {
  const data = validateInput(input, products);
  if (!actor || typeof actor !== 'string') fail('ACTOR_REQUIRED', 403);
  if (id && (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt)) fail('MENU_VERSION_REQUIRED', 409);
  return transaction(db, async tx => {
    if (data.marketId) {
      const matches = await tx.execute({ sql: 'SELECT id FROM markets WHERE id=? AND active=1', args: [data.marketId] });
      if (matches.rows.length !== 1) fail('MARKET_NOT_AVAILABLE', 422);
    }
    const before = id ? await byId(tx, id) : null;
    if (id && !before) fail('MENU_NOT_FOUND', 404);
    if (before?.isActive) fail('UNPUBLISH_BEFORE_EDIT', 409);
    if (before?.isArchived) fail('RESTORE_BEFORE_EDIT', 409);
    if (before && before.updatedAt !== expectedUpdatedAt) fail('MENU_VERSION_CONFLICT', 409);
    const target = id || randomUUID();
    const at = new Date(Math.max(Date.now(), before ? Date.parse(before.updatedAt) + 1 : 0)).toISOString();
    if (!id) await tx.execute({ sql: 'INSERT INTO menus(id,market_id,title,description,image_url,thumbnail_url,canva_url,print_url,week_start,week_end,active,archived,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,0,0,?,?)',
      args: [target, data.marketId || null, data.title, data.description, data.imageUrl, data.thumbnailUrl, data.canvaUrl, data.printUrl, data.weekStart, data.weekEnd, at, at] });
    else {
      const changed = await tx.execute({ sql: 'UPDATE menus SET market_id=?,title=?,description=?,image_url=?,thumbnail_url=?,canva_url=?,print_url=?,week_start=?,week_end=?,updated_at=? WHERE id=? AND updated_at=? AND active=0 AND archived=0',
        args: [data.marketId || null, data.title, data.description, data.imageUrl, data.thumbnailUrl, data.canvaUrl, data.printUrl, data.weekStart, data.weekEnd, at, target, expectedUpdatedAt] });
      if (Number(changed.rowsAffected) !== 1) fail('MENU_VERSION_CONFLICT', 409);
    }
    await children(tx, target, data);
    const after = await byId(tx, target);
    await audit(tx, target, id ? 'update' : 'create', before, after, actor);
    return after;
  });
}
export async function changeWeeklyPublication(db, id, expectedUpdatedAt, action, products, actor, now = new Date(), supportedMarketSlugs = []) {
  if (!actor || typeof actor !== 'string') fail('ACTOR_REQUIRED', 403);
  if (!['publish','unpublish','archive','restore'].includes(action) || !id || !expectedUpdatedAt) fail('INVALID_PUBLICATION_ACTION', 422);
  return transaction(db, async tx => {
    const before = await byId(tx, id);
    if (!before) fail('MENU_NOT_FOUND', 404);
    if (before.updatedAt !== expectedUpdatedAt) fail('MENU_VERSION_CONFLICT', 409);
    if (action === 'publish') {
      if (before.isArchived) fail('MENU_ARCHIVED', 409);
      const { isValidWeeklyWindow, mapWeeklyProductRefs } = await import('./current-turso.mjs');
      if (!isValidWeeklyWindow(before.weekStart, before.weekEnd) || !(now instanceof Date) || !Number.isFinite(now.getTime())) fail('INVALID_WEEK_DATE', 409);
      if (Date.parse(before.weekStart) > now.getTime() || Date.parse(before.weekEnd) < now.getTime()) fail('MENU_NOT_CURRENT_WEEK', 409);
      if (before.marketId) {
        const market = await tx.execute({ sql: 'SELECT slug FROM markets WHERE id=? AND active=1', args: [before.marketId] });
        if (market.rows.length !== 1 || typeof market.rows[0].slug !== 'string' || !supportedMarketSlugs.includes(market.rows[0].slug)) fail('MARKET_MAPPING_UNVERIFIED', 409);
        const sameSlug = await tx.execute({ sql: 'SELECT id FROM markets WHERE slug=? AND active=1 LIMIT 2', args: [market.rows[0].slug] });
        if (sameSlug.rows.length !== 1 || sameSlug.rows[0].id !== before.marketId) fail('MARKET_MAPPING_UNVERIFIED', 409);
      }
      if (!before.linkedProducts.length || mapWeeklyProductRefs(before.linkedProducts, products).status !== 'mapped') fail('INVALID_PRODUCT_SELECTION', 409);
      const other = await tx.execute({
        sql: 'SELECT week_start,week_end FROM menus WHERE active=1 AND id<>? LIMIT 100', args:[id]
      });
      // Keep the history intact. Only an earlier, finished interval can coexist.
      if (other.rows.length >= 100 || other.rows.some(row =>
        !endedBefore(row.week_start, row.week_end, Date.parse(before.weekStart))))
        fail('UNPUBLISH_OTHER_MENU_FIRST', 409);
    }
    if (action === 'archive' && before.isActive) fail('UNPUBLISH_BEFORE_ARCHIVE', 409);
    const at = new Date(Math.max(Date.now(), Date.parse(before.updatedAt) + 1)).toISOString();
    const changed = await tx.execute({ sql: 'UPDATE menus SET active=?, archived=?, updated_at=? WHERE id=? AND updated_at=?',
      args: [action === 'publish' ? 1 : 0, action === 'archive' ? 1 : action === 'restore' ? 0 : Number(before.isArchived), at, id, expectedUpdatedAt] });
    if (Number(changed.rowsAffected) !== 1) fail('MENU_VERSION_CONFLICT', 409);
    const after = await byId(tx, id);
    await audit(tx, id, action === 'publish' ? 'activate' : action === 'archive' ? 'archive' : 'update', before, after, actor);
    return after;
  });
}
