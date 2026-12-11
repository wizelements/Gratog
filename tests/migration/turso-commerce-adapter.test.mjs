import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {
  reserveTursoCheckoutInventory,releaseTursoCheckoutInventory,commitTursoCheckoutInventory,
  reconcileTursoVerifiedRefund,
} from '../../lib/checkout/turso-commerce.mjs';

const L='fixture-location';
const scoped=(orderId,items=[{productId:'sku1',quantity:1}])=>({orderId,locationId:L,currency:'USD',items:items.map(i=>({...i,variationId:i.productId+'-v',unitPriceCents:1199}))});
function historicalHold(x,id){
 const t=new Date().toISOString();
 assert.equal(x.raw.prepare('UPDATE inventory SET current_stock=current_stock-1 WHERE product_id=? AND current_stock>=1').run('sku1').changes,1);
 x.raw.prepare("INSERT INTO checkout_stock_claims(order_id,status,items_fingerprint,reserved_at,updated_at) VALUES (?,'reserved',?,?,?)").run(id,'historic',t,t);
 x.raw.prepare('INSERT INTO checkout_stock_claim_items VALUES (?,?,?)').run(id,'sku1',1);
}
function fixture(){
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  for(const name of readdirSync('db/migrations').filter(n=>n.endsWith('.sql')).sort()){
    raw.exec(readFileSync('db/migrations/'+name,'utf8'));
  }
  const timestamp=new Date().toISOString();
  for(const sku of ['sku1','sku2','sku3']){
    raw.prepare('INSERT INTO products(id,name) VALUES (?,?)').run(sku,sku);
    raw.prepare('INSERT INTO inventory(product_id,current_stock,source,updated_at) VALUES (?,?,?,?)')
       .run(sku,sku==='sku3'?0:2,'test',timestamp);
    raw.prepare('INSERT INTO product_variations(id,product_id,square_variation_id,price_cents,currency) VALUES (?,?,?,?,?)').run(sku+'-v',sku,sku+'-v',1199,'USD');
    raw.prepare('INSERT INTO checkout_inventory_scopes(product_id,variation_id,location_id,current_stock,active,source,merchant_receipt_id,square_readback_id,verified_at,verified_until,updated_at) VALUES (?,?,?,?,1,?,?,?,?,?,?)').run(sku,sku+'-v',L,sku==='sku3'?0:2,'square_rest_merchant_reconciled','fixture','fixture',timestamp,new Date(Date.now()+3600000).toISOString(),timestamp);
  }
  for(const id of ['o1','o2','o3','o4']){
    raw.prepare('INSERT INTO orders(id,source_collection,status,total_cents,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run(id,'orders','pending',1199,timestamp,timestamp);
    raw.prepare('UPDATE orders SET checkout_attempt_key=?,fulfillment_json=?,payment_status=? WHERE id=?').run('attempt-'+id,JSON.stringify({squareLocationId:L}),'pending',id);
    raw.prepare('INSERT INTO order_items(id,order_id,product_id,variation_id,external_catalog_id,name_snapshot,quantity,unit_price_cents,total_cents,position) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id+'-line',id,'sku1','sku1-v','sku1-v','fixture',1,1199,1199,0);
  }
  const tx = {
    get:async(sql,...args)=>raw.prepare(sql).get(...args),
    all:async(sql,...args)=>raw.prepare(sql).all(...args),
    run:async(sql,...args)=>raw.prepare(sql).run(...args),
  };
  const db={...tx,transactionAsync:(fn)=>({immediate:async()=>{
    raw.exec('BEGIN IMMEDIATE');
    try { const v=await fn(tx); raw.exec('COMMIT'); return v; }
    catch(e){raw.exec('ROLLBACK');throw e}
  }})};
  return {raw,db,stock:(sku)=>raw.prepare('SELECT current_stock FROM inventory WHERE product_id=?').get(sku).current_stock,
    scopedStock:(sku)=>raw.prepare('SELECT current_stock FROM checkout_inventory_scopes WHERE product_id=?').get(sku).current_stock,
    claims:()=>raw.prepare('SELECT count(*) count FROM checkout_stock_claims').get().count,
    ledger:()=>raw.prepare('SELECT count(*) count FROM square_refund_entries').get().count};
}
test('reserve is single-write, idempotent, and rejects different payload on replay',async()=>{
 const x=fixture();
 try{
   assert.deepEqual(await reserveTursoCheckoutInventory(x.db,scoped('o1')),{valid:true,alreadyReserved:false});
   assert.equal(x.scopedStock('sku1'),1);
   assert.deepEqual(await reserveTursoCheckoutInventory(x.db,scoped('o1')),{valid:true,alreadyReserved:true});
   assert.deepEqual(await reserveTursoCheckoutInventory(x.db,scoped('o1',[{productId:'sku1',quantity:2}])),{valid:false,code:'CHECKOUT_STOCK_CLAIM_CONFLICT'});
   assert.equal(x.scopedStock('sku1'),1);assert.equal(x.claims(),1);
 }finally{x.raw.close()}
});
test('multi-item out-of-stock error rolls back previous item debit and claim',async()=>{
 const x=fixture();
 try{
   x.raw.prepare('UPDATE orders SET total_cents=2398 WHERE id=?').run('o1');
   x.raw.prepare('INSERT INTO order_items(id,order_id,product_id,variation_id,external_catalog_id,name_snapshot,quantity,unit_price_cents,total_cents,position) VALUES (?,?,?,?,?,?,?,?,?,?)').run('extra','o1','sku3','sku3-v','sku3-v','fixture',1,1199,1199,1);
   assert.deepEqual(await reserveTursoCheckoutInventory(x.db,scoped('o1',[{productId:'sku1',quantity:1},{productId:'sku3',quantity:1}])),
    {valid:false,code:'INVENTORY_UNAVAILABLE'});
   assert.equal(x.scopedStock('sku1'),2);assert.equal(x.claims(),0);
 }finally{x.raw.close()}
});
test('historical decline release restores aggregate once; legacy claim cannot authorize fresh scoped sale',async()=>{
 const x=fixture();
 try{
  historicalHold(x,'o1');
  assert.equal(await releaseTursoCheckoutInventory(x.db,'o1'),true);
  assert.equal(await releaseTursoCheckoutInventory(x.db,'o1'),false);
  assert.equal(x.stock('sku1'),2);
  assert.equal((await reserveTursoCheckoutInventory(x.db,scoped('o1'))).valid,false);
  assert.equal(x.stock('sku1'),2);assert.equal(x.claims(),1);
 }finally{x.raw.close()}
});
test('captured order commits without double debit or duplicate inventory event',async()=>{
 const x=fixture();
 try{
  assert.deepEqual(await commitTursoCheckoutInventory(x.db,'o1'),{managed:false,skipped:false,debited:0});
  historicalHold(x,'o1');
  assert.deepEqual(await commitTursoCheckoutInventory(x.db,'o1'),{managed:true,skipped:false,debited:1});
  assert.deepEqual(await commitTursoCheckoutInventory(x.db,'o1'),{managed:true,skipped:true,debited:0});
  assert.equal(x.stock('sku1'),1);
  assert.equal(x.raw.prepare('SELECT COUNT(*) n FROM inventory_events WHERE order_id=?').get('o1').n,1);
  assert.equal(await releaseTursoCheckoutInventory(x.db,'o1'),false);
 }finally{x.raw.close()}
});
test('refund ledger supports partial/full, replays exact ID, blocks tampered and over-refund',async()=>{
 const x=fixture(),base={orderId:'o1',paymentId:'p1',paidCents:1199,currency:'USD'};
 try{
  assert.deepEqual(await reconcileTursoVerifiedRefund(x.db,{...base,refundId:'r1',amountCents:500}),{
   fullyRefunded:false,paymentStatus:'partially_refunded',refundedCents:500,paidCents:1199,alreadyRecorded:false
  });
  assert.equal((await reconcileTursoVerifiedRefund(x.db,{...base,refundId:'r1',amountCents:500})).alreadyRecorded,true);
  await assert.rejects(reconcileTursoVerifiedRefund(x.db,{...base,refundId:'r1',amountCents:400}),/REUSED_WITH_CHANGED/);
  await assert.rejects(reconcileTursoVerifiedRefund(x.db,{...base,refundId:'r2',amountCents:700}),/EXCEEDS_CAPTURED/);
  const full=await reconcileTursoVerifiedRefund(x.db,{...base,refundId:'r2',amountCents:699});
  assert.equal(full.paymentStatus,'refunded');assert.equal(full.refundedCents,1199);assert.equal(x.ledger(),2);
 }finally{x.raw.close()}
});
test('invalid quantities, missing orders and lost write confirmation cannot authorize payments',async()=>{
 const x=fixture();
 try{
  assert.deepEqual(await reserveTursoCheckoutInventory(x.db,scoped('o1',[{productId:'sku1',quantity:1.5}])),{valid:false,code:'INVALID_SCOPED_ORDER_ITEMS'});
  assert.deepEqual(await reserveTursoCheckoutInventory(x.db,scoped('o1',[{productId:'sku1',quantity:9007199254740991}])),{valid:false,code:'INVALID_SCOPED_ORDER_ITEMS'});
  await assert.rejects(reserveTursoCheckoutInventory(x.db,scoped('does-not-exist')),/ORDER_NOT_FOUND/);
  const broken={...x.db,transactionAsync:(fn)=>({immediate:async()=>{
   x.raw.exec('BEGIN');
   const fake={...x.db,run:async (...args)=>{await x.db.run(...args);return {rowsAffected:1}}};
   try{const v=await fn(fake);x.raw.exec('COMMIT');return v}catch(e){x.raw.exec('ROLLBACK');throw e}
  }})};
  await assert.rejects(reserveTursoCheckoutInventory(broken,scoped('o1')),/TURSO_SCOPED_WRITE_NOT_CONFIRMED/);
  assert.equal(x.scopedStock('sku1'),2);assert.equal(x.claims(),0);
 }finally{x.raw.close()}
});
