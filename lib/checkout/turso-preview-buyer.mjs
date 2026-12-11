import {createHash} from 'node:crypto';
import {openTursoPreview,priceTursoPreviewCart,validateTursoPreviewPickup,TursoPreviewRefusal,TURSO_PREVIEW_DATABASE_NAME} from './turso-preview-runtime.mjs';
import {createOrReuseTursoPricedOrder} from './turso-order-admission.mjs';
import {reserveTursoCheckoutInventory} from './turso-commerce.mjs';
import {beginScopedPayment,releaseScopedDefinitiveDecline,verifyScopedProviderOrder,scopedPaymentNote,providerAttemptKey} from './turso-scoped-reservation.mjs';
import {finalizeVerifiedTursoSquarePayment} from './turso-payment-finalization.mjs';
import {generateOrderAccessToken,verifyOrderAccessToken} from '../order-access-token.js';

const deadline=()=>AbortSignal.timeout(18000);
const base='https://connect.squareupsandbox.com';
async function square(path,method='GET',body) {
  if(!path.startsWith('/v2/')||path.includes('://'))throw new Error('INVALID_SQUARE_PATH');
  const response=await fetch(new URL(path,base),{
    method,redirect:'error',signal:deadline(),
    headers:{Authorization:'Bearer '+process.env.SQUARE_ACCESS_TOKEN,
      'Square-Version':'2026-09-16','Content-Type':'application/json'},
    ...(body?{body:JSON.stringify(body)}:{})
  });
  const json=await response.json().catch(()=>({}));
  return {ok:response.ok,status:response.status,json};
}
function buyerToken(orderId,email) {
  return generateOrderAccessToken({orderId,customerEmail:email,ttlMs:30*60*1000});
}
function clientError(code,status=409) {return new TursoPreviewRefusal(code,status);}
export async function createTursoPreviewBuyerOrder(body,attemptKey) {
  const db=await openTursoPreview();
  const priced=await priceTursoPreviewCart(db,body,{forReservation:true});
  if(typeof attemptKey!=='string'||attemptKey.length<8||attemptKey.length>200)
    throw clientError('CHECKOUT_KEY_REQUIRED',428);
  const customer={name:body.customer.name.trim(),email:body.customer.email.trim().toLowerCase(),
    phone:String(body.customer.phone||'').slice(0,35)};
  const fulfillment={...await validateTursoPreviewPickup(db,body),squareLocationId:process.env.SQUARE_LOCATION_ID};
  const itemIdentity=priced.items.map(({productId,variationId,quantity,unitPriceCents})=>({productId,variationId,quantity,unitPriceCents}));
  const fingerprint=createHash('sha256').update(JSON.stringify(
    {customer,fulfillment,items:itemIdentity,totalCents:priced.totalCents})).digest('hex');
  const created=await createOrReuseTursoPricedOrder(db,{
    attemptKey,fingerprint,customer,fulfillment,subtotalCents:priced.subtotalCents,
    taxCents:priced.taxCents,totalCents:priced.totalCents,items:priced.items,
  });
  const held=await reserveTursoCheckoutInventory(db,{
    orderId:created.orderId,
    items:priced.items,locationId:fulfillment.squareLocationId,currency:priced.currency,
  });
  if(!held.valid)throw clientError(held.code||'INVENTORY_UNAVAILABLE',409);
  const token=buyerToken(created.orderId,customer.email);
  if(!token) throw new Error('GUEST_ORDER_ACCESS_UNAVAILABLE');
  const record=await db.get('SELECT status,payment_status FROM orders WHERE id=?',created.orderId);
  return {success:true,order:{
    id:created.orderId,orderNumber:'TOG-'+created.orderId.slice(-8),
    status:record.status,paymentStatus:record.payment_status,orderAccessToken:token,
    orderAccessTokenExpiresAt:new Date(Date.now()+30*60*1000).toISOString(),
    items:priced.items.map(line=>({...line,price:line.unitPriceCents/100,
      lineTotal:line.lineTotalCents/100})),
    pricing:{subtotal:priced.subtotal,deliveryFee:0,tip:0,discount:0,tax:0,total:priced.total},
    fulfillment,
  },certificationStorage:'isolated_turso_preview'};
}
export async function payTursoPreviewBuyerOrder(body) {
  return payScopedPreviewOrder(await openTursoPreview(),body,square,async(db,orderId)=>{
    const {sendTursoPreviewQaOutbox}=await import('./turso-preview-webhook.mjs');
    return sendTursoPreviewQaOutbox(db,orderId);
  });
}
export async function payScopedPreviewOrder(db,body,square,notify) {
  const orderId=body?.orderId;
  const sourceId=body?.sourceId;
  const token=body?.orderAccessToken||body?.token;
  if(typeof orderId!=='string'||orderId.length>200||
    typeof sourceId!=='string'||sourceId.length<3||sourceId.length>400||
    typeof token!=='string'||!token) throw clientError('PAYMENT_INPUT_INVALID',400);
  const order=await db.get(
    'SELECT id,total_cents,currency,payment_status,customer_snapshot_json,square_order_id FROM orders WHERE id=?',orderId);
  if(!order)throw clientError('ORDER_NOT_FOUND',404);
  let customer;try{customer=JSON.parse(order.customer_snapshot_json)}catch{throw clientError('ORDER_CONTACT_CORRUPT',503)}
  if(!verifyOrderAccessToken(token,{expectedOrderId:orderId,expectedEmail:customer.email}))
    throw clientError('ORDER_ACCESS_TOKEN_INVALID',401);
  const cents=Number(order.total_cents);
  if(!Number.isSafeInteger(cents)||cents<=0||order.currency!=='USD'||
     Number(body.amountCents)!==cents)throw clientError('PAYMENT_AMOUNT_MISMATCH',409);
  const prior=await db.get(
    "SELECT square_payment_id,amount_cents FROM payments WHERE order_id=? AND status='COMPLETED'",orderId);
  if(['refunded','partially_refunded','canceled','cancelled'].includes(order.payment_status))
    throw clientError('ORDER_ALREADY_CLOSED',409);
  if(prior) {
    if(Number(prior.amount_cents)!==cents)throw clientError('PAYMENT_RECONCILIATION_REQUIRED',503);
    const provider=await square('/v2/payments/'+encodeURIComponent(prior.square_payment_id));
    if(!provider.ok||provider.json.payment?.status!=='COMPLETED'||
       Number(provider.json.payment.amount_money?.amount)!==cents)
      throw clientError('PAYMENT_RECONCILIATION_REQUIRED',503);
    return {success:true,payment:{
      id:prior.square_payment_id,status:'COMPLETED',amountCents:cents,
      currency:'USD',receiptUrl:provider.json.payment.receipt_url||null,
    },orderId,orderAccessToken:token,reused:true};
  }
  const recovering=order.payment_status==='payment_processing';
  if(order.payment_status!=='pending'&&!recovering)
    throw clientError('PAYMENT_RECONCILIATION_REQUIRED',503);
  const locationId=process.env.SQUARE_LOCATION_ID;
  const claim=await db.get('SELECT * FROM checkout_stock_claims WHERE order_id=?',orderId);
  if(claim?.scope_version!==1||claim.status!=='reserved'||
     claim.payment_state!==(recovering?'dispatching':'ready')||claim.scope_location_id!==locationId)
    throw clientError('INVENTORY_RESERVATION_REQUIRED',409);
  const rawLines=await db.all('SELECT external_catalog_id,quantity,unit_price_cents,total_cents FROM order_items WHERE order_id=? ORDER BY position',orderId);
  const lines=rawLines.map(l=>({catalog_object_id:l.external_catalog_id,quantity:String(l.quantity)}));
  if(!lines.length||rawLines.some(l=>!l.external_catalog_id||!Number.isSafeInteger(l.quantity)||l.quantity<1||!Number.isSafeInteger(l.unit_price_cents)||l.unit_price_cents<1||l.total_cents!==l.quantity*l.unit_price_cents))
    throw clientError('ORDER_PRICING_CORRUPT',503);
  if(recovering) {
    const scope={orderId,squareOrderId:order.square_order_id,locationId,cents};
    const payment=await recoverScopedPayment(square,scope,rawLines,claim.payment_key);
    return completeScopedBuyerPayment(db,scope,payment,token,notify,true);
  }
  const loc=await square('/v2/locations');
  if(!loc.ok||!Array.isArray(loc.json.locations)||
     !loc.json.locations.some(x=>x.id===process.env.SQUARE_LOCATION_ID&&x.status==='ACTIVE'))
    throw clientError('SQUARE_SANDBOX_LOCATION_INVALID',503);
  let squareOrderId=order.square_order_id;
  if(!squareOrderId) {
    const created=await square('/v2/orders','POST',{
      idempotency_key:'ord-'+orderId,
      order:{location_id:process.env.SQUARE_LOCATION_ID,reference_id:orderId,line_items:lines,
        metadata:{turso_certification_database:TURSO_PREVIEW_DATABASE_NAME,turso_preview_commit:process.env.VERCEL_GIT_COMMIT_SHA||'local-certification'}},
    });
    squareOrderId=created.json.order?.id;
    if(!created.ok||!squareOrderId||
       Number(created.json.order.total_money?.amount)!==cents)
      throw clientError('SQUARE_ORDER_RECONCILIATION_REQUIRED',503);
    const linked=await db.run(
      'UPDATE orders SET square_order_id=? WHERE id=? AND square_order_id IS NULL',
      squareOrderId,orderId);
    if(Number(linked.changes)!==1){
      const known=await db.get('SELECT square_order_id FROM orders WHERE id=?',orderId);
      if(known?.square_order_id!==squareOrderId)
        throw clientError('SQUARE_ORDER_RECONCILIATION_REQUIRED',503);
    }
  }
  const providerOrder=await square('/v2/orders/'+encodeURIComponent(squareOrderId));
  if(!providerOrder.ok||!verifyScopedProviderOrder(providerOrder.json.order,{orderId,squareOrderId,locationId:process.env.SQUARE_LOCATION_ID,cents,rawLines}))
    throw clientError('SQUARE_ORDER_RECONCILIATION_REQUIRED',503);
  // Fence the only permitted dispatch before any external payment side effect.
  let paymentKey;
  try{({paymentKey}=await beginScopedPayment(db,{orderId,locationId:process.env.SQUARE_LOCATION_ID,squareOrderId}));}
  catch(e){if(e.code)throw clientError(e.code,409);throw e;}
  let paid;
  try{paid=await square('/v2/payments','POST',{
    source_id:sourceId,idempotency_key:paymentKey,
    amount_money:{amount:cents,currency:'USD'},
    location_id:process.env.SQUARE_LOCATION_ID,order_id:squareOrderId,
    reference_id:orderId,buyer_email_address:customer.email,autocomplete:true,note:scopedPaymentNote(paymentKey),
  });}catch{throw clientError('PAYMENT_RECONCILIATION_REQUIRED',503);}
  if(await releaseScopedDefinitiveDecline(db,{orderId,paymentKey,result:paid}))
    throw clientError('PAYMENT_DECLINED_START_NEW_CHECKOUT',409);
  // No new payment key or dispatch after any unknown result, including a timeout.
  const payment=paid.json.payment;
  if(!paid.ok||!payment?.id||payment.status!=='COMPLETED') {
    throw clientError('PAYMENT_RECONCILIATION_REQUIRED',503);
  }
  const scope={orderId,squareOrderId,locationId,cents};
  const verified=await readCompletedScopedPayment(square,scope,payment.id,paymentKey);
  return completeScopedBuyerPayment(db,scope,verified,token,notify);
}

async function readSquareForPaymentRecovery(square,path) {
  const result=await square(path).catch(()=>null);
  if(!result?.ok)throw clientError('PAYMENT_RECONCILIATION_REQUIRED',503);
  return result.json;
}

async function recoverScopedPayment(square,scope,rawLines,paymentKey) {
  if(!scope.squareOrderId||paymentKey!=='pay-'+scope.orderId)
    throw clientError('PAYMENT_RECONCILIATION_REQUIRED',503);
  const response=await readSquareForPaymentRecovery(square,'/v2/orders/'+encodeURIComponent(scope.squareOrderId));
  const order=response?.order;
  if(!verifyScopedProviderOrder(order,{...scope,rawLines})||!Array.isArray(order.tenders)||order.tenders.length!==1)
    throw clientError('PAYMENT_RECONCILIATION_REQUIRED',503);
  // A missing or ambiguous tender leaves the existing claim and payment key fenced.
  return readCompletedScopedPayment(square,scope,order.tenders[0]?.payment_id,paymentKey);
}

async function readCompletedScopedPayment(square,scope,paymentId,paymentKey) {
  if(typeof paymentId!=='string'||!paymentId||paymentId.length>200)
    throw clientError('PAYMENT_RECONCILIATION_REQUIRED',503);
  const response=await readSquareForPaymentRecovery(square,'/v2/payments/'+encodeURIComponent(paymentId));
  const verified=response?.payment;
  if(verified?.id!==paymentId||verified.status!=='COMPLETED'||
     providerAttemptKey(verified.note)!==paymentKey||verified.order_id!==scope.squareOrderId||
     verified.location_id!==scope.locationId||verified.reference_id!==scope.orderId||
     verified.amount_money?.amount!==scope.cents||verified.amount_money?.currency!=='USD')
    throw clientError('PAYMENT_RECONCILIATION_REQUIRED',503);
  return verified;
}

async function completeScopedBuyerPayment(db,{orderId,cents},verified,token,notify,recovered=false) {
  await finalizeVerifiedTursoSquarePayment(db,{orderId,providerVerified:true,
    squarePayment:{id:verified.id,idempotencyKey:providerAttemptKey(verified.note),providerNote:verified.note,status:'COMPLETED',
      amountCents:cents,currency:'USD',locationId:verified.location_id,squareOrderId:verified.order_id,referenceId:verified.reference_id}});
  // Email side effects are never allowed to change an already captured payment.
  // Outbox claims and provider IDs make retry/reconciliation explicit.
  let notificationAccepted=0;
  try {
    const delivery=await notify(db,orderId);
    notificationAccepted=delivery.accepted||0;
  } catch { /* outstanding outbox is deliberately not marked delivered */ }

  return {success:true,payment:{
    id:verified.id,status:'COMPLETED',amountCents:cents,currency:'USD',
    receiptUrl:verified.receipt_url||null,
  },orderId,orderAccessToken:token,notificationAccepted,...(recovered?{reused:true}:{})};
}

/** Guest payment-status poll only; never accepts an arbitrary payment ID. */
export async function getTursoPreviewBuyerPaymentStatus({orderId,orderAccessToken}) {
  const db=await openTursoPreview();
  if(typeof orderId!=='string'||orderId.length>200)
    throw clientError('ORDER_ID_INVALID',400);
  const order=await db.get('SELECT id,status,payment_status,customer_snapshot_json FROM orders WHERE id=?',orderId);
  if(!order)throw clientError('ORDER_NOT_FOUND',404);
  let customer;try{customer=JSON.parse(order.customer_snapshot_json)}catch{throw clientError('ORDER_CONTACT_CORRUPT',503)}
  if(!verifyOrderAccessToken(orderAccessToken,{expectedOrderId:orderId,expectedEmail:customer.email}))
    throw clientError('UNAUTHORIZED',401);
  const payment=await db.get(
    "SELECT square_payment_id,status,amount_cents,currency FROM payments WHERE order_id=? AND status='COMPLETED'",orderId);
  return {success:true,order:{
    id:orderId,orderNumber:'TOG-'+orderId.slice(-8),status:order.status,
    paymentStatus:order.payment_status,
  },payment:payment?{
    id:payment.square_payment_id,status:'COMPLETED',
    amountCents:Number(payment.amount_cents),currency:payment.currency,
  }:undefined};
}
