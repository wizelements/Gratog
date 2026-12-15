// These are reference photos, never a list of purchasable products.
export const counterDrinks = [
  { name:'Kissed by Gods', slug:'kissed-by-gods', itemId:'OAMZ3IUIU75QRNH7WJETSPX6', variationId:'24IR66LLZDKD2NMM3FI4JKPG' },
  { name:'Supplemint', slug:'supplemint', itemId:'CN4ZZMMCI2ZTIMU56X7DFHNJ', variationId:'XHR54S6JWGZJC5HDPGSGSK2L', sample:'03', symbol:'Mint leaf' },
];
export function counterLink(drink, published) {
  const fallback = '/catalog';
  if (!counterDrinks.includes(drink) || !Array.isArray(published)) return fallback;
  const matches = published.filter(row => row && (row.slug === drink.slug || row.id === drink.itemId || row.squareId === drink.itemId));
  if (matches.length !== 1) return fallback;
  const row = matches[0];
  const itemIds = [row.id,row.squareId,row.squareData?.catalogObjectId].filter(Boolean);
  const variants = [row.variationId,row.squareData?.variationId].filter(Boolean);
  if (row.slug !== drink.slug || !itemIds.length || !itemIds.every(id => id === drink.itemId) ||
      !variants.length || !variants.every(id => id === drink.variationId) ||
      row.inventoryVerified !== true || row.checkoutReady !== true || row.inStock !== true ||
      row.isArchived === true || row.squareData?.isArchived === true || row.isActive === false) return fallback;
  return '/product/' + drink.slug;
}
