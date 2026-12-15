import type { Db } from 'mongodb';
import { merchantCatalogScopeFilter } from '@/lib/catalog-environment';

// Either direction of the mapping must return exactly one owner in each
// collection. Include legacy nested aliases when searching for duplicates.
// The nested catalogObjectId is a parent in syncToUnified records and a
// variation on the square-catalog projection, which also carries itemId.
export async function verifyOrderMapping(
  db: Db, productId: string, variationId: string, parentId: string,
): Promise<boolean> {
  if (typeof productId !== 'string' || !productId || !parentId || !variationId || parentId === variationId) return false;
  const conditions = [
    { id: parentId }, { squareId: parentId }, { squareItemId: parentId },
    { 'squareData.itemId': parentId }, { 'squareData.catalogObjectId': { $in: [parentId, variationId] } },
    { 'variations.id': variationId }, { 'squareData.variationId': variationId },
    { 'variations.variationId': variationId }, { 'variations.catalogObjectId': variationId },
    { catalogObjectId: variationId },
    { 'squareData.variations.id': variationId }, { 'item_data.variations.id': variationId },
    { variationId }, { squareVariationId: variationId },
  ];
  const read = async (collection: string, local: boolean) => {
    const matches = await db.collection(collection).find({
      $and: [merchantCatalogScopeFilter(), { $or: local ? [...conditions, { id: productId }] : conditions }],
    }).limit(2).toArray();
    if (matches.length !== 1) return false;
    const record = matches[0];
    if (record.id !== (local ? productId : parentId) ||
        record.squareIsArchived === true || record.squareData?.isArchived === true ||
        record.isArchived === true || record.is_archived === true || record.is_deleted === true ||
        record.isDeleted === true || record.isActive === false || record.available === false ||
        !Array.isArray(record.variations)) return false;
    const nested = record.squareData;
    const parents = [record.squareId, record.squareItemId, nested?.itemId,
      nested?.itemId ? undefined : nested?.catalogObjectId].filter(v => v != null);
    if (parents.some(id => id !== parentId) || (!parents.length && record.id !== parentId)) return false;
    const ids = record.variations.map((v: any) => v?.id);
    if (ids.some((id: unknown) => typeof id !== 'string' || !id) ||
        new Set(ids).size !== ids.length || !ids.includes(variationId)) return false;
    if (record.variations.some((v: any) =>
        (v?.variationId != null && v.variationId !== v.id) ||
        (v?.catalogObjectId != null && v.catalogObjectId !== v.id) ||
        (v?.id === variationId && (v.isDeleted || v.isArchived || v.is_deleted)))) return false;
    const aliases = [record.catalogObjectId, record.variationId, record.squareVariationId, nested?.variationId,
      nested?.itemId ? nested.catalogObjectId : undefined].filter(v => v != null);
    if (new Set(aliases).size > 1 || aliases.some(id => !ids.includes(id))) return false;
    for (const variants of [nested?.variations, record.item_data?.variations]) {
      if (variants == null) continue;
      if (!Array.isArray(variants) || variants.length !== ids.length ||
          new Set(variants.map((v: any) => v?.id)).size !== ids.length ||
          variants.some((v: any) => !ids.includes(v?.id))) return false;
    }
    return true;
  };
  return await read('unified_products', true) && await read('square_catalog_items', false);
}
