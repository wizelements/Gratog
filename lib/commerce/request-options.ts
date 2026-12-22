// Reference data for uncharged requests only. These IDs do not certify stock,
// enable checkout, select a weekly menu, or grant a location assignment.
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

export function checkCartLine(line: {slug:string;name:string;variationId:string;size?:string;variantLabel?:string;
  priceCents:number;price:number;catalogObjectId?:string;variant?:{id:string;name:string;price:number}|null;marketExclusive?:boolean;isPreorder?:boolean;fulfillmentType?:string}) {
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
