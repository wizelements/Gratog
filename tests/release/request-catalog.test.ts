import { expect, it, afterEach, vi } from 'vitest';
import { requestCatalog, loadCatalogReferences, readRequestCatalog, requestProduct } from '@/lib/commerce/request-catalog';
import { productMatchesSearchQuery } from '@/lib/storefront-query';
import { hasPositiveCheckoutStock, isArchivedProduct } from '@/lib/request-handoff.mjs';
import { requestOption } from '@/lib/commerce/request-options';
import { APPROVED_IMAGES } from '@/lib/approved-product-images.mjs';
const state=vi.hoisted(()=>({execute:vi.fn()}));
vi.mock('@/lib/commerce/request-database.mjs',()=>({requestDatabase:()=>state}));
afterEach(()=>vi.resetAllMocks());
const identity=APPROVED_IMAGES.find((x:any)=>x.slug==='herbal-vibe')!;
const reference={item:identity.itemId,variation:requestOption('herbal-vibe')!.id,currency:'USD',listed:1,enabled:1,cents:1599};
it('never converts a price or identity match into a stock claim or exposes historical pricing',async()=>{
  const rows=requestCatalog([reference]);
  expect(rows).toHaveLength(9);
  expect(rows.filter((x:any)=>x.marketPickupOnly)).toHaveLength(6);
  expect(rows.some(hasPositiveCheckoutStock)).toBe(false);
  expect(rows.find((x:any)=>x.slug==='herbal-vibe')).toMatchObject({price:15.99,referenceStatus:'reference_matched'});
  for(const data of [[{...reference,cents:1499}],[{...reference,currency:'CAD'}],[{...reference,enabled:0}],
    [{...reference,item:'other'}],[reference,reference],[]]){
    const row=requestCatalog(data).find((p:any)=>p.slug==='herbal-vibe');
    expect(row).toMatchObject({priceCents:1599,referenceStatus:'needs_confirmation',checkoutReady:false,variations:[]});
    expect(JSON.stringify(row)).not.toContain(reference.variation);
  }
});
it('does not switch stores or use demo stock when the scoped read fails',async()=>{
  state.execute.mockRejectedValue(Error('unavailable'));
  const result=await readRequestCatalog();
  expect(result.source).toBe('reviewed_inquiries_only');
  expect(result.products.every((p:any)=>!p.inStock&&!p.inventoryVerified&&!p.checkoutReady)).toBe(true);
  expect((await requestProduct('herbal-vibe'))?.priceCents).toBe(1599);
  expect(isArchivedProduct(await requestProduct('black-minerals'))).toBe(true);
  expect(await requestProduct('unknown')).toBeNull();
});
it('returns only the requestable gel, recognizes aliases, and limits the reference query',async()=>{
  state.execute.mockResolvedValue({rows:[reference]});
  const result=await readRequestCatalog({category:'gels'});
  expect(result.products.map((p:any)=>p.slug)).toEqual(['soursop-chai-gel']);
  expect(productMatchesSearchQuery(requestCatalog().find((p:any)=>p.slug==='apg'),'apg')).toBe(true);
  expect(state.execute.mock.calls[0][0].sql).not.toMatch(/metadata|description|inventory/i);
  state.execute.mockResolvedValue({rows:Array(101).fill(reference)});
  await expect(loadCatalogReferences(state)).rejects.toThrow('CATALOG_REVIEW_REQUIRED');
});
