import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readSquareLiveInventory, inventoryForVariation } from '../lib/square-live-inventory';
import { readApprovedSquareMenuStock, CURRENT_MENU } from '../lib/square-menu-stock';

const environment = { SQUARE_ACCESS_TOKEN: 'fake-test-token', SQUARE_LOCATION_ID: 'LOC_1', SQUARE_ENVIRONMENT: 'sandbox' };
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf-8');

describe('Square inventory is real, location-scoped and never invented', () => {
  it('reads each Square variation with state and location filtering', async () => {
    const calls: any[] = [];
    const fetcher = vi.fn(async (url: string, opts: any) => {
      calls.push({url,body:JSON.parse(opts.body)});
      return { ok:true, json: async()=>({ counts:[
        {catalog_object_id:'VAR_A',location_id:'LOC_1',state:'IN_STOCK',quantity:'16',calculated_at:'2026-10-30T14:00:00Z'},
        {catalog_object_id:'VAR_A',location_id:'OTHER',state:'IN_STOCK',quantity:'600'},
        {catalog_object_id:'VAR_B',location_id:'LOC_1',state:'SOLD',quantity:'100'},
        {catalog_object_id:'VAR_B',location_id:'LOC_1',state:'IN_STOCK',quantity:'0'},
      ] }) };
    });
    const counts = await readSquareLiveInventory(['VAR_A','VAR_B'],{env:environment,fetcher});
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('squareupsandbox.com/v2/inventory/counts/batch-retrieve');
    expect(calls[0].body.location_ids).toEqual(['LOC_1']);
    expect(counts.get('VAR_A').quantity).toBe(16);
    expect(counts.get('VAR_B').quantity).toBe(0);
    expect(inventoryForVariation(counts,{id:'NOT_REPORTED'})).toMatchObject({quantity:null,countStatus:'unknown'});
    expect(inventoryForVariation(counts,{id:'VAR_A',itemVariationData:{trackInventory:false}})).toMatchObject({quantity:null,countStatus:'unknown'});
  });

  it('paginates and chooses the latest count per variation',async()=>{
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ok:true,json:async()=>({counts:[{catalog_object_id:'A',location_id:'LOC_1',state:'IN_STOCK',quantity:'2',calculated_at:'2026-10-29'}],cursor:'PAGE2'})})
      .mockResolvedValueOnce({ok:true,json:async()=>({counts:[{catalog_object_id:'A',location_id:'LOC_1',state:'IN_STOCK',quantity:'1',calculated_at:'2026-10-30'}]})});
    const counts=await readSquareLiveInventory(['A'],{env:environment,fetcher});
    expect(counts.get('A').quantity).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('quarantines negative and invalid Square counts without making the full menu fail', async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ counts: [
      {catalog_object_id:'OVERSOLD',location_id:'LOC_1',state:'IN_STOCK',quantity:'-6'},
      {catalog_object_id:'MALFORMED',location_id:'LOC_1',state:'IN_STOCK',quantity:'not-a-number'},
      {catalog_object_id:'GOOD',location_id:'LOC_1',state:'IN_STOCK',quantity:'12'},
    ]})}));
    const counts=await readSquareLiveInventory(['OVERSOLD','MALFORMED','GOOD'],{env:environment,fetcher});
    expect(inventoryForVariation(counts,{id:'OVERSOLD'})).toMatchObject({quantity:0,countStatus:'negative_on_hand'});
    expect(inventoryForVariation(counts,{id:'MALFORMED'})).toMatchObject({quantity:null,countStatus:'invalid'});
    expect(inventoryForVariation(counts,{id:'GOOD'})).toMatchObject({quantity:12,countStatus:'reported'});
    expect(counts.size).toBe(3);
  });

  it('never claims stock on Square errors or missing configuration',async()=>{
    await expect(readSquareLiveInventory(['A'],{env:{},fetcher:vi.fn()})).rejects.toThrow('SQUARE_INVENTORY_CONFIGURATION_REQUIRED');
    await expect(readSquareLiveInventory(['A'],{env:environment,fetcher:vi.fn(async()=>({ok:false}))})).rejects.toThrow('SQUARE_INVENTORY_READ_FAILED');
  });

  it('audits all nine approved menu items, including juices, without inventing stock', async()=>{
    const objects = CURRENT_MENU.map((target,index)=>({
      type:'ITEM',id:'ITEM_'+index,item_data:{name:target.aliases[0],variations:[{
        id:'VAR_'+index,item_variation_data:{name:'16 oz bottle',track_inventory:true}
      }]}
    }));
    objects.push({type:'ITEM',id:'RETIRED',item_data:{name:'Peach Lemonade',variations:[]}} as any);
    const fetcher = vi.fn(async (url:string) => {
      if(url.includes('/v2/catalog/list')) return {ok:true,json:async()=>({objects})};
      return {ok:true,json:async()=>({counts:[{
        catalog_object_id:'VAR_0',location_id:'LOC_1',state:'IN_STOCK',quantity:'0'
      }]})};
    });
    const audit = await readApprovedSquareMenuStock({env:environment,fetcher});
    expect(audit.report).toHaveLength(9);
    expect(audit.report[0]).toMatchObject({status:'found',onHand:0,countStatus:'reported'});
    expect(audit.report[1]).toMatchObject({status:'unverified',onHand:null,countStatus:'unknown'});
    expect(audit.retired).toContainEqual({itemId:'RETIRED',name:'Peach Lemonade',archived:false});
    expect(audit.fullyVerified).toBe(false);
  });
  it('preserves all seven merchant-reported 16oz counts for reconciliation, never for checkout', () => {
    const snapshot = JSON.parse(read('ops/reconciliation/2026-10-31-merchant-bottle-counts.json'));
    const counted = Object.fromEntries(snapshot.items.map((item: any) => [item.slug, item.reportedQuantity]));
    expect(counted).toEqual({
      'calm-waters': 12,
      supplemint: 28,
      'gracious-roots': 1,
      'kissed-by-gods': 11,
      'melon-rita': 4,
      'passion-guava-pineapple': 11,
      'herbal-vibe': 12,
    });
    expect(snapshot.verificationStatus).toBe('merchant_reported_not_square_verified');
    expect(snapshot.countsAreCheckoutAuthorization).toBe(false);
    expect(snapshot.uncounted).toContain('apg');
    expect(CURRENT_MENU.some(item => item.slug === 'herbal-vibe')).toBe(true);
    expect(CURRENT_MENU.some(item => item.slug === 'apg')).toBe(true);
    const route = read('app/api/admin/square-menu-inventory/route.ts');
    expect(route).toContain("withAdminMiddleware");
    expect(route).toContain("checkoutAuthorization: false");
    expect(route).toContain("item.countStatus === 'reported'");
    // Reported counts are audit-only; never imported by checkout or stock
    // seeding code.
    expect(read('lib/custom-inventory.js')).not.toContain('merchant-bottle-counts.json');
    expect(read('app/api/payments/route.ts')).not.toContain('merchant-bottle-counts.json');
  });

  it('removes artificial 99-unit and 25-unit stock from checkout paths',()=>{
    const direct=read('app/api/storefront/square-catalog/route.ts');
    const inventory=read('lib/custom-inventory.js');
    const storefront=read('lib/storefront-products.js');
    expect(direct).toContain('await readSquareLiveInventory(variationIds)');
    expect(direct).not.toContain('stockQuantity: 99');
    expect(inventory).not.toContain("process.env.DEFAULT_PRODUCT_STOCK || 25");
    expect(inventory).toContain('const DEFAULT_STOCK = 0');
    expect(inventory).toContain('stockVerifiedAt');
    expect(inventory).toContain('stockSource');
    expect(storefront).toContain("Inventory verification is temporarily unavailable.");
  });
});

it('does not coerce absent or malformed Square quantities to a reported zero or saleable number', async () => {
  const raw = [null, false, '', ' ', '0x20', '2e4', 1.5, [], {}, '0.000', '7.0'];
  const ids = raw.map((_, index) => 'variation-' + index);
  const fetcher = vi.fn(async () => ({ok:true,json:async()=>({counts: raw.map((quantity,index) => ({
    catalog_object_id:ids[index],location_id:'LOC_1',state:'IN_STOCK',quantity,
  }))})}));
  const counts = await readSquareLiveInventory(ids,{env:environment,fetcher});
  for (const id of ids.slice(0,9)) expect(counts.get(id)).toMatchObject({countStatus:'invalid',quantity:null});
  expect(counts.get(ids[9])).toMatchObject({countStatus:'reported',quantity:0});
  expect(counts.get(ids[10])).toMatchObject({countStatus:'reported',quantity:7});
});
