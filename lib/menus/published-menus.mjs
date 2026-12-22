import { readCurrentWeeklyMenuInTransaction, mapWeeklyProductRefs } from './current-turso.mjs';

// A draft may be archived without ever having been published. For public
// history, require every customer-facing field to match a published version.
// Never return the editable design link or the private audit record.
function matchesPublication(menu, audit) {
  if (!audit) return false;
  let published;
  try { published = JSON.parse(audit); } catch { return false; }
  if (published?.isActive !== true || published.isArchived !== false) return false;
  const fields = ['id', 'title', 'description', 'imageUrl', 'thumbnailUrl', 'printUrl',
    'marketId', 'weekStart', 'weekEnd'];
  return fields.every(field => menu[field] === published[field]) &&
    JSON.stringify(menu.linkedProducts) === JSON.stringify(published.linkedProducts) &&
    JSON.stringify(menu.seasonalTags) === JSON.stringify(published.seasonalTags);
}

// Read the publication and its products in one snapshot to prevent mixing
// a published title with a newer, private selection.
export async function publicMenus(db, products, activeMarkets, includeHistory = false, now = new Date()) {
  const tx = await db.transaction('read');
  try {
    const { status, menu } = await readCurrentWeeklyMenuInTransaction(tx, now);
    if (status === 'unavailable') throw Error('WEEKLY_MENU_UNAVAILABLE');
    const mapped = menu && status === 'active' && mapWeeklyProductRefs(menu.productRefs, products).status === 'mapped';
    const marketOk = menu && (!menu.marketId || activeMarkets.filter(m => m.id === menu.marketSlug).length === 1);
    const currentId = mapped && marketOk ? menu.id : null;
    const result = await tx.execute({
      sql: `SELECT id, title, description, image_url, thumbnail_url, print_url, market_id,
             CASE WHEN archived=1 THEN (
               SELECT after_json FROM menu_operations
               WHERE menu_id=menus.id AND operation='activate'
               ORDER BY occurred_at DESC, id DESC LIMIT 1
             ) END AS published,
             week_start, week_end, active, archived, created_at, updated_at,
             (SELECT json_group_array(product_id) FROM
               (SELECT product_id FROM menu_products WHERE menu_id=menus.id ORDER BY position)) AS refs,
             (SELECT json_group_array(tag) FROM menu_tags WHERE menu_id=menus.id) AS tags
             FROM menus WHERE (active=1 AND archived=0 AND id=?) OR (?=1 AND archived=1 AND active=0)
             ORDER BY active DESC, week_start DESC LIMIT 100`,
      args: [currentId,includeHistory ? 1 : 0],
    });
    await tx.commit();
    return result.rows.flatMap(row => {
      const summary = {
        id:row.id, title:row.title, description:row.description || '', imageUrl:row.image_url,
        thumbnailUrl:row.thumbnail_url || '', printUrl:row.print_url || '',
        marketId:row.market_id || '', weekStart:row.week_start, weekEnd:row.week_end,
        isActive:Number(row.active)===1, isArchived:Number(row.archived)===1,
        linkedProducts:JSON.parse(row.refs), seasonalTags:JSON.parse(row.tags),
        createdAt:row.created_at, updatedAt:row.updated_at,
      };
      return !summary.isArchived || matchesPublication(summary, row.published) ? [summary] : [];
    });
  } finally { tx.close(); }
}
