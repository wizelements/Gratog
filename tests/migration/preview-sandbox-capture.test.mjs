import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { verifySandboxCapture } from '../../scripts/lib/verify-sandbox-capture.mjs';

const orderId='514d512b-d904-40e5-a245-9be7f4c6cb21';
const paymentId='test-payment';
const amount_money={amount:1199,currency:'USD'};
const refundId='test-refund';
const basePayment={id:paymentId,status:'COMPLETED',order_id:'test-order',
  reference_id:orderId,location_id:'LYSFJ7XXCPQG5',amount_money};
const baseRefund={id:refundId,status:'COMPLETED',payment_id:paymentId,amount_money};

function fixture(t,{payment={},refund={},failPost=false,afterRefund=()=>{}}={}) {
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  for (const file of ['0002_core_commerce','0012_checkout_payment_invariants']) {
    sql.exec(readFileSync(new URL('../../db/migrations/'+file+'.sql',import.meta.url),'utf8'));
  }
  sql.prepare("INSERT INTO orders(id,source_collection,square_order_id,status,payment_status,total_cents,amount_paid_cents,created_at,updated_at) VALUES (?,'orders','test-order','paid','paid',1199,1199,'now','now')").run(orderId);
  sql.prepare("INSERT INTO payments(id,order_id,square_payment_id,status,amount_cents,currency) VALUES ('p',?,?,'COMPLETED',1199,'USD')").run(orderId,paymentId);
  function event(id,type,kind,providerObjectId) {
    sql.prepare("INSERT INTO webhook_events(event_id,provider,event_type,status,result_json) VALUES (?,'square',?,'processed',?)")
      .run(id,type,JSON.stringify({kind,providerObjectId,paymentId,orderId}));
  }
  event('pay','payment.created','captured_or_replayed',paymentId);
  const posts=[];
  const report={orderId,paymentId,refundVerified:false,refundReconciled:false};
  const ctx={report, db:{get:async(q,...params)=>sql.prepare(q).get(...params),
    all:async(q,...params)=>sql.prepare(q).all(...params)},
    check:(message,passed)=>assert.ok(passed,message), eventually:fn=>fn(),
    square:async(path,method='GET',body)=>{
      if (method==='GET' && path==='/v2/payments/'+paymentId) return {ok:true,body:{payment:{...basePayment,...payment}}};
      if (method==='POST' && path==='/v2/refunds') {
        posts.push(body);
        if (failPost) throw Error('Unknown refund outcome');
        return {ok:true,body:{refund:{id:refundId}}};
      }
      assert.equal(method,'GET');
      assert.equal(path,'/v2/refunds/'+refundId);
      sql.prepare("UPDATE orders SET payment_status='refunded' WHERE id=?").run(orderId);
      sql.prepare("INSERT INTO square_refund_entries VALUES (?,?,?,1199,'USD','now')").run(refundId,orderId,paymentId);
      event('refund','refund.updated','refunded_or_replayed',refundId);
      afterRefund(sql,event);
      return {ok:true,body:{refund:{...baseRefund,...refund}}};
    }};
  return {ctx,sql,posts,report};
}

test('one full refund with signed events for the correct objects; no outbox dependency',async t=>{
  const f=fixture(t,{afterRefund:(_,event)=>event('also-created','refund.created','refunded_or_replayed',refundId)});
  await verifySandboxCapture(f.ctx);
  assert.equal(f.posts.length,1);
  assert.equal(f.posts[0].idempotency_key,'cert-ref-'+orderId);
  assert.equal(f.posts[0].payment_id,paymentId);
  assert.deepEqual(f.posts[0].amount_money,amount_money);
  assert.equal(f.report.refundVerified,true);
  assert.equal(f.report.refundReconciled,true);
});
test('refund follows a known capture even if the database becomes unreachable',async t=>{
  const f=fixture(t);
  f.ctx.db.get=async()=>{throw Error('Turso unavailable')};
  await assert.rejects(verifySandboxCapture(f.ctx),/Turso unavailable/);
  assert.equal(f.posts.length,1);
  assert.equal(f.report.refundVerified,true);
  assert.equal(f.report.refundReconciled,false);
});
test('ambiguous refund is never reissued',async t=>{
  const f=fixture(t,{failPost:true});
  await assert.rejects(verifySandboxCapture(f.ctx),/Unknown refund outcome/);
  assert.equal(f.posts.length,1);
  assert.equal(f.report.refundVerified,false);
});
for (const [name,change] of Object.entries({
  id:{id:'other'}, market:{location_id:'other'}, reference:{reference_id:'other'},
  amount:{amount_money:{amount:99,currency:'USD'}}, state:{status:'PENDING'}
})) test('no refund on mismatched capture '+name,async t=>{
  const f=fixture(t,{payment:change});
  await assert.rejects(verifySandboxCapture(f.ctx),/independent Square Sandbox capture/);
  assert.equal(f.posts.length,0);
});
for (const [name,change] of Object.entries({
  id:{id:'other'},payment:{payment_id:'other'},amount:{amount_money:{amount:1199,currency:'CAD'}}
})) test('reject wrong refund readback '+name,async t=>{
  const f=fixture(t,{refund:change});
  await assert.rejects(verifySandboxCapture(f.ctx),/independently verified full/);
  assert.equal(f.posts.length,1);
  assert.equal(f.report.refundVerified,false);
});
for (const [name,command] of Object.entries({
  'missing event':"DELETE FROM webhook_events WHERE event_id='pay'",
  'other provider object':"UPDATE webhook_events SET result_json=json_set(result_json,'$.providerObjectId','old') WHERE event_id='refund'",
  'other payment':"UPDATE square_refund_entries SET payment_id='other'",
  'duplicate ledger entry':"INSERT INTO square_refund_entries SELECT 'extra',order_id,payment_id,amount_cents,currency,confirmed_at FROM square_refund_entries"
})) test('unreconciled if '+name,async t=>{
  const f=fixture(t,{afterRefund:sql=>sql.exec(command)});
  await assert.rejects(verifySandboxCapture(f.ctx),/signed Square payment|exactly one full refund/);
  assert.equal(f.report.refundVerified,true);
  assert.equal(f.report.refundReconciled,false);
});
