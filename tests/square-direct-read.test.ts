import { expect, it } from 'vitest';
import { readDisplayItems } from '@/lib/catalog/square-direct-read';
import { sanitizePublicProductCopy } from '@/lib/public-product-copy';
const id = 'CN4ZZMMCI2ZTIMU56X7DFHNJ';
const v = { type: 'ITEM_VARIATION', id:'XHR54S6JWGZJC5HDPGSGSK2L',
  itemVariationData:{itemId:id,priceMoney:{currency:'USD'}} };
const item = {id, type:'ITEM',itemData:{name:'SuppleMint', variations:[v]}};
const page = (data:unknown[], next?:unknown) => ({data,hasNextPage:()=>!!next,getNextPage:async()=>next});
it('reads beyond page one without publishing unrelated products',async()=>{
  expect(await readDisplayItems(page([{type:'ITEM',id:'extra'}],page([item])),'test')).toEqual([item]);
});
it('quarantines reused variation identities across pages, locations and parent conflicts',async()=>{
  expect(await readDisplayItems(page([item],page([{...item,id:'extra'}])),'test')).toEqual([]);
  for (const other of [{...item,isDeleted:true},{...item,absentAtLocationIds:['test']},
    {...item,itemData:{...item.itemData,name:'Strawberry Bliss'}},
    {...item,itemData:{...item.itemData,isArchived:true}},
    {...item,itemData:{...item.itemData,variations:[{...v,itemVariationData:{...v.itemVariationData,itemId:'other'}}]}}]) {
    expect(await readDisplayItems(page([other]),'test')).toEqual([]);
  }
  await expect(readDisplayItems(page([item],{}),'test')).rejects.toThrow('incomplete');
});
it('removes disputed claims without changing merchant records',()=>{
  expect(sanitizePublicProductCopy('Mint and ginger. Supports stress response. Vitamin C • Antioxidants')).toBe('Mint and ginger.');
});
