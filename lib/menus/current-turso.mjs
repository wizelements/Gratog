import { isRetiredMenuProduct } from '../order-admission.js';

export function unavailableWeeklyReason(product) {
  if (!product || product.category === 'inactive' || product.weeklyStatus === 'inactive' ||
      product.inventoryStatus === 'inactive') return 'inactive';
  return isRetiredMenuProduct(product) ? 'retired' : null;
}

/** Read the dated menu from the existing Turso schema. Never writes or chooses a fallback week. */
const isoWithZone = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/;
function validIso(value) {
  if (typeof value !== 'string' || !isoWithZone.test(value)) return false;
  const [year, month, day, hour, minute, second] = value.slice(0, 19).split(/[-T:]/).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  return calendar.getUTCFullYear() === year && calendar.getUTCMonth() === month - 1 &&
    calendar.getUTCDate() === day && hour < 24 && minute < 60 && second < 60 && Number.isFinite(Date.parse(value));
}
// Older menus could finish at midday and keep their active flag indefinitely.
// Ignore only demonstrably expired intervals. Unknown or reversed dates still
// prevent publication. Never grant inventory from a menu.
export function endedBefore(start, end, boundary) {
  if (!validIso(start) || !validIso(end) || !Number.isFinite(boundary)) return false;
  return Date.parse(start) < Date.parse(end) && Date.parse(end) < boundary;
}
const newYork = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
function isMondayMidnight(value) {
  const fields = Object.fromEntries(newYork.formatToParts(new Date(value)).map(p=>[p.type, p.value]));
  return fields.weekday==='Mon' && fields.hour==='00' && fields.minute==='00' && fields.second==='00' && value%1000===0;
}
const absent = status => ({ status, menu: null });
export function isValidWeeklyWindow(start, end) {
  if (!validIso(start) || !validIso(end)) return false;
  const a = Date.parse(start), b = Date.parse(end);
  return b - a >= 6 * 86400000 && b - a <= 8 * 86400000 && isMondayMidnight(a) && isMondayMidnight(b+1);
}

// The caller owns the transaction. Kept separate for publicMenus, which must
// read the menu and its public projection from the very same snapshot.
export async function readCurrentWeeklyMenuInTransaction(db, now = new Date()) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return absent('invalid');
  try {
    const result = await db.execute('SELECT menus.id, menus.title, menus.market_id, menus.week_start, menus.week_end, markets.slug AS market_slug, markets.active AS market_active FROM menus LEFT JOIN markets ON menus.market_id=markets.id WHERE menus.active = 1 AND menus.archived = 0 LIMIT 101');
    if (result.rows.length > 100) return absent('invalid');
    const current = [];
    for (const row of result.rows) {
      const start = row.week_start, end = row.week_end;
      if (endedBefore(start, end, now.getTime())) continue;
      if (typeof row.id !== 'string' || !row.id.trim() || typeof row.title !== 'string' || !row.title.trim() || typeof start !== 'string' || typeof end !== 'string' ||
          (row.market_id && (typeof row.market_slug !== 'string' || !row.market_slug.trim() || Number(row.market_active) !== 1)) ||
          !isValidWeeklyWindow(start, end)) return absent('invalid');
      const a = Date.parse(start), b = Date.parse(end);
      if (a <= now.getTime() && now.getTime() <= b) current.push(row);
    }
    if (current.length === 0) return absent('none');
    if (current.length !== 1) return absent('ambiguous');
    const row = current[0];
    if (row.market_id) {
      const matches = await db.execute({ sql: 'SELECT id FROM markets WHERE slug = ? AND active = 1 LIMIT 2', args: [row.market_slug] });
      if (matches.rows.length !== 1 || matches.rows[0].id !== row.market_id) return absent('invalid');
    }
    const selection = await db.execute({
      sql: 'SELECT product_id, position FROM menu_products WHERE menu_id = ? ORDER BY position, product_id',
      args: [row.id],
    });
    if (!selection.rows.length || selection.rows.length > 200) return absent('invalid');
    const refs = [], seen = new Set(), positions = new Set();
    for (const item of selection.rows) {
      const ref = item.product_id;
      const position = Number(item.position);
      if (typeof ref !== 'string' || !ref.trim() || ref !== ref.trim() || ref.length > 200 || item.position === null || item.position === undefined ||
          !Number.isSafeInteger(position) || position < 0 || seen.has(ref.toLowerCase()) || positions.has(position)) return absent('invalid');
      seen.add(ref.toLowerCase()); positions.add(position); refs.push(ref);
    }
    return { status: 'active', menu: { id: row.id, title: row.title, marketId: row.market_id || null, marketSlug: row.market_slug || null,
      weekStart: row.week_start, weekEnd: row.week_end, productRefs: refs } };
  } catch { return absent('unavailable'); }
}

// Active status, market identity and product selection must be from one
// snapshot: an owner can unpublish and edit between any two SQL statements.
export async function readCurrentWeeklyMenu(db, now = new Date()) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return absent('invalid');
  let tx;
  try {
    tx = await db.transaction('read');
    const result = await readCurrentWeeklyMenuInTransaction(tx, now);
    await tx.commit();
    return result;
  } catch { return absent('unavailable'); }
  finally { if (tx) tx.close(); }
}

/** Exact identity only; do not choose the first of duplicates or infer an alias. */
export function mapWeeklyProductRefs(refs, products) {
  if (!Array.isArray(refs) || !Array.isArray(products)) return { status: 'invalid', products: [], issues: ['invalid_input'] };
  const selected = [], issues = [], seen = new Set();
  for (const ref of refs) {
    if (typeof ref !== 'string' || !ref.trim()) { issues.push('invalid_reference'); continue; }
    const key = ref.trim().toLowerCase();
    const candidates = products.filter(p => [p?.id, p?.slug].some(x => typeof x === 'string' && x.trim().toLowerCase() === key));
    if (candidates.length !== 1) { issues.push(`${candidates.length ? 'ambiguous' : 'missing'}:${ref}`); continue; }
    const p = candidates[0];
    if (seen.has(p)) { issues.push(`duplicate:${ref}`); continue; }
    const reason = unavailableWeeklyReason(p);
    if (reason) { issues.push(`${reason}:${ref}`); continue; }
    seen.add(p); selected.push(p);
  }
  return issues.length ? { status: 'invalid', products: [], issues } : { status: 'mapped', products: selected, issues: [] };
}
