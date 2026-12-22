// An offline projection primitive. This module makes no provider requests and
// defines no public lookup route. Callers must obtain the inputs server-side.
const ALLOWED_HOSTS = new Set([
  'items-images-production.s3.us-west-2.amazonaws.com',
  'items-images-sandbox.s3.us-west-2.amazonaws.com',
]);

function isApprovedUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ALLOWED_HOSTS.has(url.hostname) &&
      !url.username && !url.password && !url.port && !url.search && !url.hash &&
      /^\/files\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/.test(url.pathname);
  } catch {
    return false;
  }
}

/**
 * Project only explicitly approved image object IDs onto already-public items.
 * Every approval binds one exact item ID to one exact image ID. The current
 * Square object must still have that image first. Unknown and ambiguous inputs
 * preserve the existing product. This does not decide public eligibility.
 */
export function projectApprovedImages(products, approvals, squareItems, squareImages) {
  if (![products, approvals, squareItems, squareImages].every(Array.isArray)) {
    throw new TypeError('All inputs must be arrays');
  }
  const uniqueMap = (values, key) => {
    const found = new Map();
    for (const value of values) {
      const id = value?.[key];
      if (typeof id !== 'string' || !id) continue;
      found.set(id, found.has(id) ? null : value);
    }
    return found;
  };
  const approvalByItem = uniqueMap(approvals, 'itemId');
  const itemById = uniqueMap(squareItems, 'id');
  const imageById = uniqueMap(squareImages, 'id');

  return products.map(product => {
    // No slug/name matching, variation ID inference, or caller-supplied lookups.
    const itemId = product?.squareId;
    const approval = approvalByItem.get(itemId);
    const item = itemById.get(itemId);
    if (!approval || !item || item.type !== 'ITEM' || item.is_deleted || item.isDeleted) return product;
    const data = item.item_data || item.itemData || {};
    const ids = data.image_ids || data.imageIds;
    if (!Array.isArray(ids) || ids[0] !== approval.imageId) return product;
    const image = imageById.get(approval.imageId);
    if (!image || image.type !== 'IMAGE' || image.is_deleted || image.isDeleted) return product;
    const url = (image.image_data || image.imageData || {}).url;
    if (!isApprovedUrl(url)) return product;
    // Do not copy unapproved secondary images into the customer response.
    return { ...product, image: url, images: [url] };
  });
}
