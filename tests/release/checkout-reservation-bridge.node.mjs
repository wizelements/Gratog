import test from 'node:test';
import assert from 'node:assert/strict';
import { reserveCheckoutInventory, releaseCheckoutInventory, commitCheckoutInventory } from '../../lib/checkout/stock-reservation.ts';
import { verifyCanonicalSquareOrder } from '../../lib/square/canonical-variation.ts';
import { inventoryModule, fixture } from '../helpers/catalog-sync-fixture.mjs';
const items = [{ id:'ITEM', quantity:1 }];
const approved = {productId:'ITEM',currentStock:1,isActive:true,stockSource:'square_inventory_rest',stockVerifiedAt:new Date()};
const attempt = (ctx,orderId='ONE',lines=items) => reserveCheckoutInventory(ctx.db,ctx.client,{orderId,items:lines});
// A serialized memory double checks control flow. Only a replica set can prove database isolation.
function ledger(extra={}) {
  const row={...approved,...extra},claims=new Map(),events=[];
  let serial=Promise.resolve();
  const client={startSession(){return {withTransaction(fn){const p=serial.then(fn);serial=p.catch(()=>{});return p},endSession(){}}}};
  const tables={
    inventory:{
      async countDocuments({productId}) {return productId===row.productId?1:0},
      async updateOne(q,u) {
      if(q.productId!==row.productId) return {matchedCount:0};
      if(u.$inc.currentStock<0) {
        assert.ok(q.currentStock.$mod && q.$or);
        const window=q.$or.find(c=>c.stockSource===row.stockSource);
        if(row.currentStock<q.currentStock.$gte || !Number.isSafeInteger(row.currentStock) ||
          row.stockVerified===q.stockVerified.$ne || row.isActive===q.isActive.$ne ||
          !window || !row.stockVerifiedAt || row.stockVerifiedAt<window.stockVerifiedAt.$gte ||
          row.stockVerifiedAt>window.stockVerifiedAt.$lte) return {matchedCount:0};
      }
      row.currentStock+=u.$inc.currentStock;return {matchedCount:1};
    }},
    checkout_stock_claims:{async createIndex(){},async findOne(q){return claims.get(q.orderId)},
      async insertOne(v){assert.ok(!claims.has(v.orderId));claims.set(v.orderId,v)},
      async updateOne(q,u){const v=claims.get(q.orderId);if(v?.status!==q.status)return {modifiedCount:0};Object.assign(v,u.$set);return {modifiedCount:1}}},
    inventory_events:{async findOne(q){return events.find(e=>e.orderId===q.orderId)},async insertOne(v){events.push(v)}}
  };
  return {db:{collection:n=>tables[n]},row,claims,events,client};
}
test('24 competing orders for a single unit under serialized transactions',async()=>{
  const c=ledger();const results=await Promise.all(Array.from({length:24},(_,i)=>attempt(c,String(i))));
  assert.equal(results.filter(v=>v.valid).length,1);assert.equal(c.claims.size,1);assert.equal(c.row.currentStock,0);
});
test('lost response, retried claim and repeated capture create a single inventory event',async()=>{
  const c=ledger();assert.ok((await attempt(c)).valid);assert.ok((await attempt(c)).alreadyReserved);
  assert.equal((await commitCheckoutInventory(c.db,c.client,'ONE')).debited,1);
  assert.equal((await commitCheckoutInventory(c.db,c.client,'ONE')).debited,0);
  assert.equal(await releaseCheckoutInventory(c.db,c.client,'ONE'),false);
  assert.equal(c.events.length,1);assert.equal(c.row.currentStock,0);
});
test('explicit decline releases exactly once and a late capture requires reconciliation',async()=>{
  const c=ledger();await attempt(c);assert.ok(await releaseCheckoutInventory(c.db,c.client,'ONE'));
  assert.equal(await releaseCheckoutInventory(c.db,c.client,'ONE'),false);assert.equal(c.row.currentStock,1);
  await assert.rejects(commitCheckoutInventory(c.db,c.client,'ONE'),/no active stock claim/);
});
test('invalidations between preflight and debit reject the transaction',async()=>{
  for(const x of [{stockVerified:false},{isActive:false},{stockSource:'square_inventory_webhook_unverified'},{stockVerifiedAt:new Date(1)},{stockVerifiedAt:new Date(Date.now()+60000)},{currentStock:1.5}]){
    const c=ledger(x);assert.equal((await attempt(c)).valid,false);assert.equal(c.claims.size,0);
  }
});
test('combined quantities cannot overflow the safe integer range',async()=>{
  const c=ledger();const v=await attempt(c,'MAX',[...items,{id:'ITEM',quantity:Number.MAX_SAFE_INTEGER}]);
  assert.equal(v.code,'INVALID_ORDER_ITEMS');assert.equal(c.row.currentStock,1);
});
test('catalog display, checkout and the final claim reject a revoked row',async t=>{
  const r={...approved,stockVerified:false};const f=await fixture(t,[r]);
  assert.equal((await inventoryModule.applyInventorySnapshot(f.db,items))[0].checkoutReady,false);
  assert.equal((await inventoryModule.checkInventoryForPayment(f.db,items)).valid,false);
  assert.equal((await attempt(ledger(r))).valid,false);
});
test('a delivery tip and a delivery fee cannot substitute for one another at equal total',()=>{
  const order={id:'X',reference_id:'A',location_id:'SITE',total_money:{amount:1500,currency:'USD'},
    line_items:[{catalog_object_id:'V',quantity:'1',base_price_money:{amount:1000,currency:'USD'}},
      {name:'Delivery',quantity:'1',base_price_money:{amount:350,currency:'USD'}},
      {name:'Delivery tip',quantity:'1',base_price_money:{amount:150,currency:'USD'}}]};
  const input={squareOrder:order,canonicalLines:[{catalogObjectId:'V',quantity:'1',priceCents:1000}],referenceId:'A',locationId:'SITE',totalCents:1500,fulfillmentFeeCents:350,tipCents:150};
  assert.ok(verifyCanonicalSquareOrder(input).valid);
  order.line_items[1].base_price_money.amount=150;order.line_items[2].base_price_money.amount=350;
  assert.equal(verifyCanonicalSquareOrder(input).valid,false);
});
test('missing or foreign currency fails before capture even with equal cents',()=>{
  const money={amount:900,currency:'USD'};
  const line={catalog_object_id:'V',quantity:'1',base_price_money:money};
  const order={id:'X',reference_id:'A',location_id:'SITE',total_money:money,line_items:[line]};
  const verify=squareOrder=>verifyCanonicalSquareOrder({squareOrder,canonicalLines:[{catalogObjectId:'V',name:'Mint',quantity:'1',priceCents:900}],referenceId:'A',locationId:'SITE',totalCents:900,fulfillmentFeeCents:0});
  assert.ok(verify(order).valid);
  for(const currency of [undefined,'CAD']){
    const wrong={amount:900,currency};
    assert.equal(verify({...order,total_money:wrong}).code,'SQUARE_ORDER_CURRENCY_MISMATCH');
    assert.equal(verify({...order,line_items:[{...line,base_price_money:wrong}]}).code,'SQUARE_LINE_CURRENCY_MISMATCH');
  }
});
