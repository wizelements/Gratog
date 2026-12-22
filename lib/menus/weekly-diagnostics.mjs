const norm = value => typeof value === 'string' ? value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '';

function locationStatus(item, locationId) {
  if (!locationId) return 'unknown';
  const absent = item.absentAtLocationIds || item.absent_at_location_ids;
  const present = item.presentAtLocationIds || item.present_at_location_ids;
  const all = item.presentAtAllLocations ?? item.present_at_all_locations;
  if (Array.isArray(absent) && absent.includes(locationId)) return 'not_assigned';
  if (all === true || (Array.isArray(present) && present.includes(locationId))) return 'assigned';
  if (all === false) return 'not_assigned';
  return 'unknown';
}

const deleted = obj => obj?.isDeleted === true || obj?.is_deleted === true;
const itemData = obj => obj?.itemData || obj?.item_data || {};
const variationsOf = obj => Array.isArray(itemData(obj).variations) ? itemData(obj).variations : [];

function priceAtLocation(detail, override) {
  const type = override.pricingType ?? override.pricing_type ?? detail.pricingType ?? detail.pricing_type;
  if (type != null && type !== 'FIXED_PRICING') return null;
  const money = override.priceMoney ?? override.price_money ?? detail.priceMoney ?? detail.price_money;
  const raw = money?.amount;
  if (money?.currency !== 'USD' || !(typeof raw === 'bigint' || typeof raw === 'number' ||
      (typeof raw === 'string' && /^\d+$/.test(raw)))) return null;
  const cents = Number(raw);
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

/** Diagnostics only: a name candidate is not an approved identity or sellable inventory. */
export function diagnoseWeeklyProducts(products, squareItems, locationId, priceForProduct, references = {}, counts = new Map()) {
  if (!Array.isArray(products) || !Array.isArray(squareItems)) return [];
  const variantUses = new Map();
  for (const item of squareItems) for (const option of variationsOf(item)) {
    if (option?.id) variantUses.set(option.id, (variantUses.get(option.id) || 0) + 1);
  }
  return products.map(product => {
    const keys = [product.id, product.slug, product.name].map(norm).filter(Boolean);
    const key = product.slug || product.id;
    const ref = Object.prototype.hasOwnProperty.call(references,key) ? references[key] : null;
    const candidates = squareItems.filter(item => item && (keys.includes(norm(itemData(item).name)) ||
      (ref && (item.id === ref.itemId || norm(itemData(item).name) === norm(ref.itemName)))));
    const exact = ref ? candidates.filter(item => item.id === ref.itemId &&
      itemData(item).name === ref.itemName && !deleted(item)) : [];
    const item = ref ? (exact.length === 1 ? exact[0] : null) : (candidates.length === 1 ? candidates[0] : null);
    const mapping = !candidates.length ? 'missing' : candidates.length > 1 ? 'ambiguous' :
      !ref ? 'candidate_only' : !item ? 'identity_conflict' : 'exact_item';
    const data = itemData(item);
    const issues = new Set();
    if (mapping === 'ambiguous') issues.add('More than one Square item matches. Verify the item IDs before relying on price or stock.');
    if (mapping === 'identity_conflict') issues.add('Check the name and identity of Square item ' + ref.itemId);
    const variants = variationsOf(item);
    const prices = [];
    const variations = variants.map(variant => {
      const detail = variant?.itemVariationData || variant?.item_variation_data || {};
      const id = variant?.id;
      const label = String(detail.name || '');
      const duplicate = id && variantUses.get(id) > 1;
      if (duplicate) issues.add('Duplicate Square variation ' + id);
      if (deleted(variant)) issues.add('Deleted Square variation ' + id);
      const matches = Boolean(ref && id && !duplicate && !deleted(variant) &&
        Object.hasOwn(ref.variations, id) && ref.variations[id] === label &&
        (detail.itemId == null || detail.itemId === ref.itemId) &&
        (detail.item_id == null || detail.item_id === ref.itemId));
      const location = locationStatus(variant || {}, locationId);
      const overrides = detail.locationOverrides ?? detail.location_overrides ?? [];
      const here = Array.isArray(overrides) ? overrides.filter(o => locationId && (o?.locationId ?? o?.location_id) === locationId) : [];
      const override = here[0] || {};
      const uncertain = !Array.isArray(overrides) || here.length > 1 || (!locationId && overrides.length > 0);
      if (uncertain) issues.add('Check location overrides for variation ' + id);
      const soldOut = override.soldOut === true || override.sold_out === true;
      if (soldOut) issues.add('Square reports a sold-out override for ' + id + ' at this location.');
      const tracking = override.trackInventory ?? override.track_inventory ?? detail.trackInventory ?? detail.track_inventory;
      const stock = mapping === 'exact_item' && matches && locationStatus(item, locationId) === 'assigned' &&
        location === 'assigned' && !uncertain && tracking !== false ? counts.get(id) : undefined;
      const countStatus = stock?.countStatus || 'unknown';
      // A name-only candidate can be compared as a candidate. A reviewed item
      // requires its exact variation and must never inherit a replacement price.
      if (/^(16\s*oz|regular|standard|market item)(?:\b|$)/i.test(label.trim())) {
        const usable = !uncertain && !duplicate && !deleted(item) && !deleted(variant) &&
          (mapping === 'candidate_only' || (mapping === 'exact_item' && matches));
        prices.push(usable ? priceAtLocation(detail, override) : null);
      }
      return { id, label:label||'Unnamed variation', location,
        mapping:matches?'exact':'unverified', countStatus, calculatedAt:stock?.calculatedAt || null,
        quantity:countStatus==='reported'?stock.quantity:null };
    });
    const missingVariations = ref ? Object.keys(ref.variations).filter(id=>!variations.some(v=>v.id===id && v.mapping==='exact')) : [];
    const observed = prices.length === 1 ? prices[0] : null;
    const expected = priceForProduct(product);
    return {
      reference: product.slug || product.id, name: product.name,
      mapping, variations, missingVariations, issues:[...issues], listingOnDec22:ref?.listingOnDec22 || null,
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
