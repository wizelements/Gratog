// Display scope from the merchant's existing public Square feed. This is not
// a price list or an admission list. A newly discovered item stays private.
const display = new Map<string, [string, string[]]>([
  ['OAMZ3IUIU75QRNH7WJETSPX6', ['Kissed by Gods', ['24IR66LLZDKD2NMM3FI4JKPG', 'VSZHBA37GKBBUNT5ESKGGBW2']]],
  ['DOBEU7ZFRXWQB6VSECMNLMXL', ['Always Pursue Gratitude', ['WFUWO7VQM4BDOYPEBPENPAMP']]],
  ['CN4ZZMMCI2ZTIMU56X7DFHNJ', ['SuppleMint', ['XHR54S6JWGZJC5HDPGSGSK2L']]],
  ['KIJASOFCHSOG4B3GJPOQ7OQB', ['Herbal Vibe', ['AS4OJS33FJEHZMJ5W24IJ6TV']]],
  ['CIEYXH3G7FHAST6DLWMCFYS5', ['Calm Waters', ['H2DTZPLPJRMKYZIOAUWENWIR']]],
  ['42H3W4ILORABBGGWGBWM7QTS', ['Melon Rita', ['4ZCIPISYL4VOKAEBVOTYAJOJ']]],
]);

export async function readDisplayItems(first: any, locationId: string) {
  if (!locationId) throw new Error('Location required');
  const items: any[] = [];
  const seen = new Map<string, number>();
  const record = (id: string) => seen.set(id, (seen.get(id) ?? 0) + 1);
  let page = first;
  for (let i = 0; ; i++) {
    if (i >= 100 || !Array.isArray(page?.data) || typeof page.hasNextPage !== 'function') {
      throw new Error('Catalog read incomplete');
    }
    for (const item of page.data) {
      if (!item?.id || item.type !== 'ITEM') throw new Error('Invalid catalog response');
      items.push(item);
      record(item.id);
      for (const v of item.itemData?.variations ?? []) record(v.id);
    }
    if (!page.hasNextPage()) break;
    page = await page.getNextPage();
  }
  const visible = (obj: any) =>
    obj && !obj.isDeleted && !obj.isArchived && seen.get(obj.id) === 1 &&
    !obj.absentAtLocationIds?.includes(locationId) &&
    (obj.presentAtAllLocations !== false || obj.presentAtLocationIds?.includes(locationId));
  return items.filter(item => {
    const scope = display.get(item.id);
    const data = item.itemData;
    if (!scope || !visible(item) || data?.isArchived || !Array.isArray(data?.variations) ||
        data.name?.trim() !== scope[0] || data.variations.length !== scope[1].length) return false;
    return data.variations.every((v: any) => visible(v) && scope[1].includes(v.id) &&
      v.type === 'ITEM_VARIATION' && v.itemVariationData?.itemId === item.id &&
      v.itemVariationData?.priceMoney?.currency === 'USD');
  });
}
