const norm = value => typeof value === 'string' ? value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '';

function locationStatus(item, locationId) {
  if (!locationId) return 'unknown';
  const absent = item.absentAtLocationIds || item.absent_at_location_ids;
  const present = item.presentAtLocationIds || item.present_at_location_ids;
  const all = item.presentAtAllLocations ?? item.present_at_all_locations;
  if (Array.isArray(absent) && absent.includes(locationId)) return 'not_assigned';
  if (all === true || (Array.isArray(present) && present.includes(locationId))) return 'assigned';
  if (all === false && Array.isArray(present)) return 'not_assigned';
  return 'unknown';
}

/** Diagnostics only: a name candidate is not an approved identity or sellable inventory. */
export function diagnoseWeeklyProducts(products, squareItems, locationId, priceForProduct, references = {}, counts = new Map()) {
  if (!Array.isArray(products) || !Array.isArray(squareItems)) return [];
  return products.map(product => {
    const keys = [product.id, product.slug, product.name].map(norm).filter(Boolean);
    const key = product.slug || product.id;
    const ref = Object.prototype.hasOwnProperty.call(references,key) ? references[key] : null;
    const candidates = squareItems.filter(item => keys.includes(norm(item.itemData?.name || item.item_data?.name)) ||
      (ref && (item.id === ref.itemId || norm(item.itemData?.name || item.item_data?.name) === norm(ref.itemName))));
    const exact = ref ? candidates.filter(item => item.id === ref.itemId &&
      (item.itemData?.name || item.item_data?.name) === ref.itemName && !item.isDeleted && !item.is_deleted) : [];
    const item = ref ? (exact.length === 1 ? exact[0] : null) : (candidates.length === 1 ? candidates[0] : null);
    const mapping = !candidates.length ? 'missing' : candidates.length > 1 ? 'ambiguous' :
      !ref ? 'candidate_only' : !item ? 'identity_conflict' : 'exact_item';
    const data = item?.itemData || item?.item_data || {};
    const variants = Array.isArray(data.variations) ? data.variations : [];
    const variations = variants.map(variant => {
      const detail = variant.itemVariationData || variant.item_variation_data || {};
      const label = String(detail.name || '');
      const matches = Boolean(ref && item && ref.variations[variant.id] === label &&
        (!detail.itemId || detail.itemId === ref.itemId) && (!detail.item_id || detail.item_id === ref.itemId));
      const location = locationStatus(variant,locationId);
      const stock = matches && location==='assigned' && detail.trackInventory !== false && detail.track_inventory !== false
        ? counts.get(variant.id) : undefined;
      const countStatus = stock?.countStatus || 'unknown';
      return { id:variant.id, label:label||'Unnamed variation', location,
        mapping:matches?'exact':'unverified', countStatus, calculatedAt:stock?.calculatedAt || null,
        quantity:countStatus==='reported'?stock.quantity:null };
    });
    const missingVariations = ref ? Object.keys(ref.variations).filter(id=>!variations.some(v=>v.id===id && v.mapping==='exact')) : [];
    const eligibleNames = variants.filter(v => {
      const d = v.itemVariationData || v.item_variation_data || {};
      return /^(16\s*oz|regular|standard|market item)(?:\b|$)/i.test(String(d.name || '').trim());
    });
    const v = eligibleNames.length === 1 ? eligibleNames[0] : null;
    const vdata = v?.itemVariationData || v?.item_variation_data;
    const money = vdata?.priceMoney || vdata?.price_money;
    const amount = Number(money?.amount);
    const observed = money?.currency === 'USD' && Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
    const expected = priceForProduct(product);
    return {
      reference: product.slug || product.id, name: product.name,
      mapping, variations, missingVariations, listingOnDec22:ref?.listingOnDec22 || null,
      onlineVisibility:(data.ecomVisibility || data.ecom_visibility || 'unverified'),
      website: 'published on dated menu',
      candidates: candidates.map(c => ({ id: c.id, name: c.itemData?.name || c.item_data?.name || '',
        location: locationStatus(c, locationId), archived: c.isArchived === true || c.is_archived === true || c.itemData?.isArchived === true || c.item_data?.is_archived === true })),
      expectedCents: Number.isSafeInteger(expected) ? expected : null,
      observedCents: observed,
      price: observed === null || !Number.isSafeInteger(expected) ? 'unverified' : observed === expected ? 'matches_ledger' : 'conflict',
      visibility: 'selected_for_dated_menu', physicalStock: 'unverified', purchaseEligibility: 'unverified',
    };
  });
}
