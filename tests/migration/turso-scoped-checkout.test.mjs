import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {reserveTursoCheckoutInventory,releaseTursoCheckoutInventory,commitTursoCheckoutInventory} from '../../lib/checkout/turso-commerce.mjs';
import {beginScopedPayment,releaseScopedDefinitiveDecline} from '../../lib/checkout/turso-scoped-reservation.mjs';
import {finalizeVerifiedTursoSquarePayment,finalizeVerifiedTursoSquareRefund} from '../../lib/checkout/turso-payment-finalization.mjs';
import {payScopedPreviewOrder} from '../../lib/checkout/turso-preview-buyer.mjs';
import {reconcileScopedSignedWebhook} from '../../lib/checkout/turso-preview-webhook.mjs';
import {readScopedPreviewStorefront,priceTursoPreviewCart} from '../../lib/checkout/turso-preview-runtime.mjs';
import {generateOrderAccessToken} from '../../lib/order-access-token.js';

const L='LYSFJ7XXCPQG5', L2='location-other';
const P='DDM6ISOPLK3ZKP6JAVV36BQU', V='3YUSTFWEJBWIXDCVBIT2DNGN', V2='size64';
const email='test@example.invalid', money=1199;
const now=()=>new Date().toISOString();
const line=(variationId=V,quantity=1)=>({productId:P,variationId,quantity,unitPriceCents:money});
const args=(orderId,items=[line()],locationId=L)=>({orderId,items,locationId,currency:'USD'});
const count=(raw,t)=>raw.prepare('SELECT count(*) n FROM '+t).get().n;
const claim=(raw,id)=>raw.prepare('SELECT * FROM checkout_stock_claims WHERE order_id=?').get(id);
const stock=(raw,v=V,l=L)=>raw.prepare('SELECT current_stock FROM checkout_inventory_scopes WHERE product_id=? AND variation_id=? AND location_id=?').get(P,v,l)?.current_stock;
const legacyStock=raw=>raw.prepare('SELECT current_stock FROM inventory WHERE product_id=?').get(P).current_stock;

function connect(path=':memory:'){
  const raw=new DatabaseSync(path);
  raw.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=15000;');
  const tx={get:async(sql,...p)=>raw.prepare(sql).get(...p),all:async(sql,...p)=>raw.prepare(sql).all(...p),run:async(sql,...p)=>raw.prepare(sql).run(...p)};
  let tail=Promise.resolve();
  const db={...tx,transactionAsync:fn=>({immediate:()=>{
    const job=tail.then(async()=>{raw.exec('BEGIN IMMEDIATE');try{const value=await fn(tx);raw.exec('COMMIT');return value;}catch(e){raw.exec('ROLLBACK');throw e;}});
    tail=job.catch(()=>{});return job;
  }})};
  return {raw,db};
}
function migrate(raw,onlyOld=false){
  for(const f of readdirSync('db/migrations').filter(n=>n.endsWith('.sql')).sort()){
    if(onlyOld&&f.startsWith('0030_'))continue;
    raw.exec(readFileSync('db/migrations/'+f,'utf8'));
  }
}
function addScope(raw,v=V,l=L,n=1,stale=false){
  const date=new Date(Date.now()-120000).toISOString(), until=new Date(Date.now()+(stale?-60000:3600000)).toISOString();
  raw.prepare('INSERT INTO checkout_inventory_scopes(product_id,variation_id,location_id,current_stock,active,source,merchant_receipt_id,square_readback_id,verified_at,verified_until,updated_at) VALUES (?,?,?,?,1,?,?,?,?,?,?)')
    .run(P,v,l,n,'square_rest_merchant_reconciled','merchant-fixture','provider-fixture',date,until,now());
}
function seed(raw,scoped=true){
  raw.prepare('INSERT INTO products(id,name) VALUES (?,?)').run(P,'Calm Waters');
  for(const v of [V,V2])raw.prepare('INSERT INTO product_variations(id,product_id,square_variation_id,name,price_cents,currency) VALUES (?,?,?,?,?,?)').run(v,P,v,v===V?'16 oz':'64 oz',money,'USD');
  raw.prepare('INSERT INTO inventory(product_id,current_stock,source,updated_at) VALUES (?,?,?,?)').run(P,99,'historical-fixture',now());
  if(scoped){addScope(raw);addScope(raw,V2,L,3);addScope(raw,V,L2,4);}
}
function addOrder(raw,id,items=[line()],loc=L){
  const total=items.reduce((s,i)=>s+i.quantity*i.unitPriceCents,0);
  raw.prepare('INSERT INTO orders(id,source_collection,status,payment_status,total_cents,currency,created_at,updated_at,checkout_attempt_key,fulfillment_json,customer_snapshot_json,square_order_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,'orders','pending','pending',total,'USD',now(),now(),'attempt-'+id,JSON.stringify({type:'pickup_market',squareLocationId:loc}),JSON.stringify({email,name:'Fixture Buyer'}),'sqord-'+id);
  const insert=raw.prepare('INSERT INTO order_items(id,order_id,product_id,variation_id,external_catalog_id,name_snapshot,quantity,unit_price_cents,total_cents,position) VALUES (?,?,?,?,?,?,?,?,?,?)');
  items.forEach((i,n)=>insert.run(id+'-'+n,id,i.productId,i.variationId,i.variationId,'Fixture',i.quantity,i.unitPriceCents,i.quantity*i.unitPriceCents,n));
}
function fixture(t,scoped=true){const f=connect();t.after(()=>f.raw.close());migrate(f.raw);seed(f.raw,scoped);return f;}
async function reserve(f,id,items=[line()],loc=L){addOrder(f.raw,id,items,loc);return reserveTursoCheckoutInventory(f.db,args(id,items,loc));}
function payment(id){return {id:'payid-'+id,status:'COMPLETED',currency:'USD',amountCents:money,idempotencyKey:'pay-'+id,providerNote:'TOG scope payment:pay-'+id,locationId:L,squareOrderId:'sqord-'+id,referenceId:id};}
const decline={ok:false,status:400,json:{errors:[{category:'PAYMENT_METHOD_ERROR',code:'CARD_DECLINED'}]}};
function mockProvider(id,{outcome='success',badOrder=false,tenders=[],readbackOverrides={}}={}){
  let posts=0,readbacks=0;
  const cash={amount:money,currency:'USD'};
  const providerPayment={id:'payid-'+id,status:'COMPLETED',location_id:L,order_id:'sqord-'+id,reference_id:id,note:'TOG scope payment:pay-'+id,amount_money:cash};
  const square=async(path,method='GET',body)=>{
    if(path==='/v2/locations')return {ok:true,json:{locations:[{id:L,status:'ACTIVE'}]}};
    if(path==='/v2/orders/sqord-'+id)return {ok:true,json:{order:{id:'sqord-'+id,reference_id:id,location_id:L,total_money:cash,tenders:posts?tenders:[],line_items:[{catalog_object_id:badOrder?V2:V,quantity:'1',base_price_money:cash,total_money:cash}]}}};
    if(path==='/v2/payments'&&method==='POST'){
      posts++;
      assert.equal(body.idempotency_key,'pay-'+id);
      assert.equal(body.location_id,L);
      assert.equal(body.order_id,'sqord-'+id);
      await new Promise(r=>setTimeout(r,15));
      if(outcome==='lost')throw Error('synthetic lost response after capture');
      if(outcome==='decline')return decline;
      if(outcome==='500')return {ok:false,status:500,json:{errors:[{category:'PAYMENT_METHOD_ERROR',code:'CARD_DECLINED'}]}};
      return {ok:true,json:{payment:providerPayment}};
    }
    if(path==='/v2/payments/payid-'+id){readbacks++;return {ok:true,json:{payment:{...providerPayment,...readbackOverrides}}};}
    throw Error('Unexpected provider path '+path);
  };
  return {square,posts:()=>posts,readbacks:()=>readbacks};
}
function request(id){return {orderId:id,sourceId:'synthetic-nonce',amountCents:money,orderAccessToken:generateOrderAccessToken({orderId:id,customerEmail:email})};}
const noNotify=async()=>({accepted:0});
const pay=(f,id,m)=>payScopedPreviewOrder(f.db,request(id),m.square,noNotify);
if(!isMainThread){
  const f=connect(workerData.path);
  try{parentPort.postMessage(await reserveTursoCheckoutInventory(f.db,args(workerData.id)));}
  finally{f.raw.close();}
}else{
process.env.SQUARE_LOCATION_ID=L;
process.env.ORDER_ACCESS_TOKEN_SECRET='isolated-fixture-secret-only';
process.env.VERCEL_ENV='development';
globalThis.fetch=async()=>{throw Error('NETWORK_DISABLED_FOR_TEST');};

test('all migrations preserve existing aggregate stock and historical claims; no scope backfill',t=>{
  const f=connect();t.after(()=>f.raw.close());migrate(f.raw,true);seed(f.raw,false);addOrder(f.raw,'old');
  f.raw.prepare("INSERT INTO checkout_stock_claims(order_id,status,items_fingerprint,reserved_at,updated_at) VALUES ('old','reserved','historical',?,?)").run(now(),now());
  f.raw.prepare('INSERT INTO checkout_stock_claim_items VALUES (?,?,?)').run('old',P,1);
  f.raw.exec(readFileSync('db/migrations/0030_checkout_inventory_scopes.sql','utf8'));
  assert.equal(count(f.raw,'checkout_inventory_scopes'),0);assert.equal(claim(f.raw,'old').scope_version,0);
  assert.equal(claim(f.raw,'old').items_fingerprint,'historical');assert.equal(legacyStock(f.raw),99);
  assert.equal(f.raw.prepare('PRAGMA foreign_key_check').all().length,0);
});
test('exact reservation replay, variation/location/quantity/price changes fail and other scopes stay intact',async t=>{
  const f=fixture(t);assert.equal((await reserve(f,'a')).valid,true);
  assert.deepEqual(await reserveTursoCheckoutInventory(f.db,args('a')),{valid:true,alreadyReserved:true});
  for(const x of [args('a',[line(V2)]),args('a',[line()],L2),args('a',[line(V,2)]),args('a',[{...line(),unitPriceCents:1200}])])assert.equal((await reserveTursoCheckoutInventory(f.db,x)).valid,false);
  assert.deepEqual([stock(f.raw),stock(f.raw,V2),stock(f.raw,V,L2),legacyStock(f.raw)],[0,3,4,99]);
  assert.equal(count(f.raw,'checkout_stock_claim_scopes'),1);
});
test('multi-line failed claim rolls back the entire debit and claim header',async t=>{
  const f=fixture(t);const items=[line(V2),line(V,2)];assert.equal((await reserve(f,'a',items)).valid,false);
  assert.equal(stock(f.raw,V2),3);assert.equal(stock(f.raw),1);assert.equal(count(f.raw,'checkout_stock_claims'),0);
});
test('24 independent SQLite connections race for one unit using production reservation function',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'tog-scoped-race-')),path=join(dir,'race.sqlite');
  try{const f=connect(path);migrate(f.raw);seed(f.raw);for(let i=0;i<24;i++)addOrder(f.raw,'race'+i);f.raw.close();
    const results=await Promise.all(Array.from({length:24},(_,i)=>new Promise((resolve,reject)=>{
      const w=new Worker(new URL(import.meta.url),{workerData:{path,id:'race'+i}});
      w.once('message',resolve);w.once('error',reject);w.once('exit',c=>{if(c)reject(Error('worker exit '+c));});
    })));
    assert.equal(results.filter(r=>r.valid).length,1);assert.equal(results.filter(r=>r.code==='INVENTORY_UNAVAILABLE').length,23);
    const v=connect(path);try{assert.equal(stock(v.raw),0);assert.equal(count(v.raw,'checkout_stock_claims'),1);assert.equal(count(v.raw,'checkout_stock_claim_scopes'),1);assert.equal(legacyStock(v.raw),99);}finally{v.raw.close();}
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('unknown and expired scopes are unavailable to storefront, cart and reservation',async t=>{
  const f=fixture(t,false);addScope(f.raw,V,L,7,true);addScope(f.raw,V,L2,10);
  const snap=await readScopedPreviewStorefront(f.db);assert.equal(snap.products[0].checkoutReady,false);assert.equal(snap.products[0].stock,null);
  const body={cart:[line()],fulfillmentType:'pickup',customer:{name:'Fixture Buyer',email}};
  await assert.rejects(priceTursoPreviewCart(f.db,body),/UNAVAILABLE/);
  assert.equal((await reserve(f,'a')).valid,false);assert.equal(legacyStock(f.raw),99);
});
test('unresolved historical hold blocks new scoped admission without altering history',async t=>{
  const f=fixture(t);addOrder(f.raw,'old');
  f.raw.prepare("INSERT INTO checkout_stock_claims(order_id,status,items_fingerprint,reserved_at,updated_at) VALUES ('old','reserved','historic',?,?)").run(now(),now());
  f.raw.prepare('INSERT INTO checkout_stock_claim_items VALUES (?,?,?)').run('old',P,1);
  assert.equal((await reserve(f,'a')).code,'LEGACY_STOCK_CLAIM_RECONCILIATION_REQUIRED');
  assert.equal((await readScopedPreviewStorefront(f.db)).products[0].checkoutReady,false);
  assert.equal(claim(f.raw,'old').items_fingerprint,'historic');assert.equal(stock(f.raw),1);
});
test('actual buyer payment core admits one concurrent dispatch, verifies capture and replays without duplicate debit',async t=>{
  const f=fixture(t);await reserve(f,'a');const m=mockProvider('a');
  const r=await Promise.allSettled([pay(f,'a',m),pay(f,'a',m)]);
  assert.equal(r.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(m.posts(),1);assert.equal(claim(f.raw,'a').payment_state,'completed');
  assert.equal(count(f.raw,'payments'),1);assert.equal(count(f.raw,'inventory_events'),1);assert.equal(count(f.raw,'checkout_notification_outbox'),2);
  assert.equal((await pay(f,'a',m)).reused,true);assert.equal(m.posts(),1);assert.equal(stock(f.raw),0);
  assert.equal((await finalizeVerifiedTursoSquarePayment(f.db,{orderId:'a',squarePayment:payment('a'),providerVerified:true})).alreadyFinalized,true);
  assert.equal(count(f.raw,'inventory_events'),1);
});
test('lost response leaves hold and key fenced; verified later capture reconciles exactly once',async t=>{
  const f=fixture(t);await reserve(f,'a');const m=mockProvider('a',{outcome:'lost'});
  await assert.rejects(pay(f,'a',m),/PAYMENT_RECONCILIATION_REQUIRED/);assert.equal(claim(f.raw,'a').payment_state,'dispatching');assert.equal(stock(f.raw),0);
  await assert.rejects(pay(f,'a',m),/PAYMENT_RECONCILIATION_REQUIRED/);assert.equal(m.posts(),1);assert.equal(claim(f.raw,'a').payment_key,'pay-a');
  await assert.rejects(releaseTursoCheckoutInventory(f.db,'a'),/SCOPED_RELEASE/);
  await assert.rejects(commitTursoCheckoutInventory(f.db,'a'),/SCOPED_CAPTURE/);
  await assert.rejects(finalizeVerifiedTursoSquarePayment(f.db,{orderId:'a',squarePayment:{...payment('a'),locationId:L2},providerVerified:true}),/SCOPE_MISMATCH/);
  assert.equal((await finalizeVerifiedTursoSquarePayment(f.db,{orderId:'a',squarePayment:payment('a'),providerVerified:true})).recorded,true);
  assert.equal(count(f.raw,'payments'),1);assert.equal(stock(f.raw),0);
});
test('buyer retry reconciles a captured tender after a lost response without dispatching again',async t=>{
  const f=fixture(t);
  await reserve(f,'a');
  const m=mockProvider('a',{outcome:'lost',tenders:[{payment_id:'payid-a'}]});
  await assert.rejects(pay(f,'a',m),/PAYMENT_RECONCILIATION_REQUIRED/);
  assert.equal(claim(f.raw,'a').payment_state,'dispatching');
  assert.equal(m.posts(),1);
  const retried=await pay(f,'a',m);
  assert.equal(retried.reused,true);
  assert.equal(retried.payment.id,'payid-a');
  assert.equal((await pay(f,'a',m)).reused,true);
  assert.equal(m.posts(),1);
  assert.equal(claim(f.raw,'a').payment_state,'completed');
  assert.equal(count(f.raw,'payments'),1);
  assert.equal(count(f.raw,'inventory_events'),1);
  assert.equal(count(f.raw,'checkout_notification_outbox'),2);
  assert.equal(stock(f.raw),0);
});
test('buyer recovery with ambiguous tenders or an incorrect attempt key retains the original hold',async t=>{
  for (const [id,options,readbacks] of [
    ['ambiguous',{tenders:[{payment_id:'payid-ambiguous'},{payment_id:'another-payment'}]},0],
    ['wrong-key',{tenders:[{payment_id:'payid-wrong-key'}],readbackOverrides:{note:'TOG scope payment:pay-somewhere-else'}},1],
  ]) {
    const f=fixture(t);
    await reserve(f,id);
    const m=mockProvider(id,{outcome:'lost',...options});
    await assert.rejects(pay(f,id,m),/PAYMENT_RECONCILIATION_REQUIRED/);
    await assert.rejects(pay(f,id,m),/PAYMENT_RECONCILIATION_REQUIRED/);
    assert.equal(m.readbacks(),readbacks);
    assert.equal(m.posts(),1);
    assert.equal(claim(f.raw,id).payment_key,'pay-'+id);
    assert.equal(claim(f.raw,id).payment_state,'dispatching');
    assert.equal(count(f.raw,'payments'),0);
    assert.equal(stock(f.raw),0);
  }
});
test('verified Square event and buyer retry settle the same lost dispatch only once',async t=>{
  const f=fixture(t);
  await reserve(f,'a');
  const m=mockProvider('a',{outcome:'lost',tenders:[{payment_id:'payid-a'}]});
  await assert.rejects(pay(f,'a',m),/PAYMENT_RECONCILIATION_REQUIRED/);
  const event={id:'fixture-evt',type:'payment.updated',data:{object:{payment:{id:'payid-a'}}}};
  const webhook=()=>reconcileScopedSignedWebhook(f.db,event,async path=>(await m.square(path)).json,noNotify);
  const [buyer,callback]=await Promise.all([pay(f,'a',m),webhook()]);
  assert.equal(buyer.payment.id,'payid-a');
  assert.equal(callback.kind,'captured_or_replayed');
  assert.equal((await webhook()).replay,true);
  assert.equal(m.posts(),1);
  assert.equal(count(f.raw,'payments'),1);
  assert.equal(count(f.raw,'inventory_events'),1);
  assert.equal(count(f.raw,'checkout_notification_outbox'),2);
  assert.equal(stock(f.raw),0);
  const changed={...event,data:{object:{payment:{id:'different-payment'}}}};
  await assert.rejects(
    reconcileScopedSignedWebhook(f.db,changed,()=>assert.fail('changed event must stop before provider access'),noNotify),
    /TURSO_WEBHOOK_ID_REUSED/,
  );
});
test('500 response even with decline-shaped errors retains hold; retry cannot dispatch',async t=>{
  const f=fixture(t);await reserve(f,'a');const m=mockProvider('a',{outcome:'500'});
  await assert.rejects(pay(f,'a',m),/PAYMENT_RECONCILIATION_REQUIRED/);
  assert.equal(claim(f.raw,'a').payment_state,'dispatching');assert.equal(stock(f.raw),0);
  await assert.rejects(pay(f,'a',m),/PAYMENT_RECONCILIATION_REQUIRED/);assert.equal(m.posts(),1);
});
test('definitive issuer decline restores exactly once; new checkout can reserve released unit',async t=>{
  const f=fixture(t);await reserve(f,'a');const m=mockProvider('a',{outcome:'decline'});
  await assert.rejects(pay(f,'a',m),/PAYMENT_DECLINED_START_NEW_CHECKOUT/);
  assert.equal(claim(f.raw,'a').status,'released');assert.equal(claim(f.raw,'a').payment_state,'declined');assert.equal(stock(f.raw),1);
  assert.equal(await releaseScopedDefinitiveDecline(f.db,{orderId:'a',paymentKey:'pay-a',result:decline}),false);
  assert.equal((await reserveTursoCheckoutInventory(f.db,args('a'))).valid,false);
  assert.equal((await reserve(f,'b')).valid,true);assert.equal(stock(f.raw),0);assert.equal(count(f.raw,'payments'),0);
});
test('provider variation substitution blocks payment before dispatch',async t=>{
  const f=fixture(t);await reserve(f,'a');const m=mockProvider('a',{badOrder:true});
  await assert.rejects(pay(f,'a',m),/SQUARE_ORDER_RECONCILIATION_REQUIRED/);
  assert.equal(m.posts(),0);assert.equal(claim(f.raw,'a').payment_state,'ready');
});
test('outstanding claim prevents snapshot replacement; expiry before dispatch blocks payment',async t=>{
  const f=fixture(t);await reserve(f,'a');
  assert.throws(()=>f.raw.prepare('UPDATE checkout_inventory_scopes SET square_readback_id=? WHERE variation_id=? AND location_id=?').run('new-readback',V,L),/OUTSTANDING_CLAIM/);
  f.raw.prepare('UPDATE checkout_inventory_scopes SET active=0 WHERE variation_id=? AND location_id=?').run(V,L);
  await assert.rejects(beginScopedPayment(f.db,{orderId:'a',locationId:L,squareOrderId:'sqord-a'}),/INVENTORY_UNAVAILABLE/);
  assert.equal(claim(f.raw,'a').payment_state,'ready');
});

test('cancelled order with stale pending payment status cannot reserve or dispatch',async t=>{
 const f=fixture(t);addOrder(f.raw,'before');
 f.raw.prepare("UPDATE orders SET status='cancelled' WHERE id=?").run('before');
 assert.equal((await reserveTursoCheckoutInventory(f.db,args('before'))).valid,false);
 assert.equal(stock(f.raw),1);
 await reserve(f,'after');
 f.raw.prepare("UPDATE orders SET status='cancelled' WHERE id=?").run('after');
 const m=mockProvider('after');
 await assert.rejects(pay(f,'after',m),/PAYMENT_RECONCILIATION_REQUIRED|CHECKOUT_ORDER_NOT_PAYABLE/);
 assert.equal(m.posts(),0);assert.equal(claim(f.raw,'after').payment_state,'ready');
});
test('scoped capture and partial/full refund replays never restore stock or duplicate financial records',async t=>{
 const f=fixture(t);await reserve(f,'refund');const m=mockProvider('refund');await pay(f,'refund',m);
 const refund=(id,amountCents)=>({orderId:'refund',providerVerified:true,squareRefund:{id,paymentId:'payid-refund',status:'COMPLETED',currency:'USD',amountCents}});
 assert.equal((await finalizeVerifiedTursoSquareRefund(f.db,refund('partial',500))).paymentStatus,'partially_refunded');
 assert.equal((await finalizeVerifiedTursoSquareRefund(f.db,refund('partial',500))).alreadyRecorded,true);
 await assert.rejects(finalizeVerifiedTursoSquareRefund(f.db,refund('over',700)),/EXCEEDS_CAPTURE/);
 assert.equal((await finalizeVerifiedTursoSquareRefund(f.db,refund('rest',699))).paymentStatus,'refunded');
 assert.equal((await finalizeVerifiedTursoSquarePayment(f.db,{orderId:'refund',squarePayment:payment('refund'),providerVerified:true})).alreadyFinalized,true);
 assert.equal(stock(f.raw),0);assert.equal(legacyStock(f.raw),99);
 assert.equal(count(f.raw,'payments'),1);assert.equal(count(f.raw,'inventory_events'),1);assert.equal(count(f.raw,'square_refund_entries'),2);
});
}
