// Reference data for uncharged requests only. These IDs do not certify stock,
// enable checkout, select a weekly menu, or grant a location assignment.
import { APPROVED_IMAGES } from '@/lib/approved-product-images.mjs';
import { getProductBySlugOrId } from '@/data/products';
import { approvedUnitPriceCents } from '@/lib/merchant-pricing';

const standardOptions: Record<string,{id:string;label:string}> = {
  'calm-waters': {id:'H2DTZPLPJRMKYZIOAUWENWIR', label:'Regular'},
  'kissed-by-gods': {id:'24IR66LLZDKD2NMM3FI4JKPG', label:'16 oz'},
  'melon-rita': {id:'4ZCIPISYL4VOKAEBVOTYAJOJ',label:'Regular'},
  'supplemint': {id:'XHR54S6JWGZJC5HDPGSGSK2L',label:'Regular'},
  'apg': {id:'WFUWO7VQM4BDOYPEBPENPAMP',label:'Regular'},
  'herbal-vibe': {id:'AS4OJS33FJEHZMJ5W24IJ6TV',label:'Regular'},
};

// Resolve only exact, independently reviewed item identities. This does not
// select a variation, authorize a price, or confer purchase eligibility.
export function requestProductKey(key:string) {
  const matched = APPROVED_IMAGES.filter(item => item.itemId === key);
  const slug = matched.length === 1 ? matched[0].slug : key;
  return slug === 'pineapple-mango' ? 'pineapple-mango-lemonade' : slug;
}

export function marketInquiryOnly(slug:string) {
  return getProductBySlugOrId(slug)?.marketPickupOnly === true;
}

export function requestOption(slug:string) {
  return Object.prototype.hasOwnProperty.call(standardOptions,slug) ? standardOptions[slug] : null;
}

export function requestSizeMatches(slug:string, id:unknown, label:unknown) {
  if (id == null && label == null) return true; // an inquiry with no selected size
  const option = requestOption(slug);
  if (!option || (id != null && option.id !== id)) return false;
  const normalize = (value:string) => value.toLowerCase().replace(/\s+/g,'');
  return label == null || (typeof label === 'string' && normalize(option.label) === normalize(label));
}

type CartSelection = {slug:string;name:string;variationId:string;size?:string;variantLabel?:string;
  priceCents:number;price:number;catalogObjectId?:string;variant?:{id:string;name:string;price:number}|null;marketExclusive?:boolean;isPreorder?:boolean;fulfillmentType?:string};

// An alternate size may be quoted in an editable question, never silently
// accepted as a standard request. IDs are from the December 22 merchant read.
function knownLabel(slug:string,id:string) {
  const standard=requestOption(slug);
  if (standard && id===standard.id) return standard.label;
  if (slug==='kissed-by-gods' && id==='VSZHBA37GKBBUNT5ESKGGBW2') return '64 oz';
  return undefined;
}
function sizeEvidence(slug:string, ids:unknown[], labels:unknown[]) {
  const present=ids.filter(id=>id!=null);
  const label=typeof present[0]==='string'?knownLabel(slug,present[0]):undefined;
  const values=[...labels,label].filter(value=>value!=null);
  const normalized=values.map(v=>typeof v==='string'?v.toLowerCase().replace(/\s+/g,''):'');
  const conflict=present.some(id=>typeof id!=='string'||!id.trim())||new Set(present).size>1||
    normalized.includes('')||new Set(normalized).size>1;
  return {conflict,label:conflict?undefined:label || (typeof values[0]==='string'?values[0]:undefined)};
}

export function reviewCartSelection(line:CartSelection) {
  const size=sizeEvidence(line.slug,[line.variationId,line.catalogObjectId,line.variant?.id],
    [line.variantLabel,line.size,line.variant?.name]);
  const cents=Math.round(line.price*100);
  const priceConflict=!Number.isSafeInteger(line.priceCents) || cents!==line.priceCents ||
    (line.variant!=null && cents!==Math.round(line.variant.price*100));
  return {label:size.label,conflict:size.conflict,seenCents:size.conflict||priceConflict?undefined:cents};
}

export function readRequestLink(query:Pick<URLSearchParams,'getAll'|'get'|'has'>,slug:string) {
  const idKeys=['variationId','variantId','catalogObjectId'];
  const labelKeys=['size','variant','variation','variantLabel'];
  const prices=['price','priceCents','seenCents'];
  const marketKeys=['market','marketId','marketLocationId'];
  const keys=['product',...marketKeys,'fulfillment',...idKeys,...labelKeys,...prices];
  const size=sizeEvidence(slug,idKeys.map(k=>query.get(k)),labelKeys.map(k=>query.get(k)));
  const method=query.get('fulfillment');
  const markets=marketKeys.flatMap(key=>query.getAll(key));
  const market=markets.length===1 ? markets[0] : '';
  const quoted=prices.filter(k=>query.has(k));
  const cents=query.has('price')?Math.round(Number(query.get('price'))*100):Number(query.get('priceCents')||query.get('seenCents'));
  const ambiguous=keys.some(k=>query.getAll(k).length>1 || (query.has(k) && !query.get(k)?.trim())) ||
    markets.length>1 ||
    labelKeys.some(key=>query.has(key) && !/^[a-zA-Z0-9 ._-]{1,48}$/.test(query.get(key)?.trim()||'')) ||
    idKeys.some(key=>query.has(key) && !knownLabel(slug,query.get(key)||'')) ||
    (query.has('price') && !/^\d+(?:\.\d{1,2})?$/.test(query.get('price') || '')) ||
    ['priceCents','seenCents'].some(key => query.has(key) && !/^\d+$/.test(query.get(key) || '')) ||
    (method!==null&&!['pickup','delivery','shipping'].includes(method)) ||
    Boolean(market&&method&&method!=='pickup') || quoted.length>1 ||
    (quoted.length===1 && (!Number.isSafeInteger(cents)||cents<=0||cents>=1000000)) || size.conflict;
  return {ambiguous,market,selection:size.label,displayed:cents,
    carriesSize:[...idKeys,...labelKeys].some(k=>query.has(k)),carriesPrice:quoted.length>0};
}

export function checkCartLine(line:CartSelection) {
  if (reviewCartSelection(line).conflict) return 'size';
  if (marketInquiryOnly(line.slug) || line.marketExclusive || line.isPreorder || ['market_pickup','market_pickup_only'].includes(line.fulfillmentType||'')) return 'market';
  if (!line.slug || !line.variationId || (line.catalogObjectId != null && line.catalogObjectId!==line.variationId) ||
      !requestSizeMatches(line.slug, line.variationId, line.variantLabel) ||
      !requestSizeMatches(line.slug, line.variationId, line.size) ||
      (line.variant != null && (line.variant.id!==line.variationId ||
        !requestSizeMatches(line.slug, line.variationId, line.variant.name))))
    return 'size';
  const cents = approvedUnitPriceCents({slug:line.slug});
  if (!cents || cents !== line.priceCents || cents !== Math.round(line.price * 100) ||
      (line.variant != null && cents !== Math.round(line.variant.price * 100))) return 'price';
  return 'ok';
}
