/**
 * Scoped inventory admission, using the existing checkout_stock_claims header.
 * This module accepts only server-priced, persisted order identity. No provider
 * calls, reconciliation writes, or production configuration occur here.
 */
const key=x=>typeof x==='string'&&x.length>0&&x.length<=250&&x.trim()===x;
const positive=x=>Number.isSafeInteger(x)&&x>0;
const clock=()=>new Date().toISOString();
export const scopedPaymentNote=paymentKey=>'TOG scope payment:'+paymentKey;
export function providerAttemptKey(note){
  const prefix='TOG scope payment:';
  const k=typeof note==='string'&&note.startsWith(prefix)?note.slice(prefix.length):'';
  return /^pay-[A-Za-z0-9_-]{1,41}$/.test(k)?k:null;
}
class Refusal extends Error { constructor(code){super(code);this.code=code;} }
function check(condition,code){if(!condition)throw new Refusal(code);}
function one(result){if(result?.changes!==1)throw Error('TURSO_SCOPED_WRITE_NOT_CONFIRMED');}
function immediate(db,fn){
  if(typeof db?.transactionAsync!=='function')throw Error('TURSO_TRANSACTION_CONNECTION_REQUIRED');
  const operation=db.transactionAsync(fn);
  if(typeof operation?.immediate!=='function')throw Error('TURSO_IMMEDIATE_TRANSACTION_REQUIRED');
  return operation.immediate();
}
function normalize(raw,locationId,currency){
  check(key(locationId)&&currency==='USD'&&Array.isArray(raw)&&raw.length>0&&raw.length<=100,'INVALID_SCOPED_ORDER_ITEMS');
  const totals=new Map();
  for(const row of raw){
    const {productId,variationId,quantity,unitPriceCents}=row||{};
    check(key(productId)&&key(variationId)&&positive(quantity)&&quantity<=10000&&positive(unitPriceCents)&&
      (!row.catalogObjectId||row.catalogObjectId===variationId)&&
      (row.locationId===undefined||row.locationId===locationId)&&
      (row.currency===undefined||row.currency===currency),'INVALID_SCOPED_ORDER_ITEMS');
    const k=JSON.stringify([productId,variationId]);
    const prior=totals.get(k);
    check(!prior||prior.unitPriceCents===unitPriceCents,'INVALID_SCOPED_ORDER_ITEMS');
    const n=(prior?.quantity||0)+quantity;
    check(n<=10000&&Number.isSafeInteger(n*unitPriceCents),'INVALID_SCOPED_ORDER_ITEMS');
    totals.set(k,{productId,variationId,locationId,quantity:n,unitPriceCents,currency});
  }
  return [...totals].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([,v])=>v);
}
async function persisted(tx,orderId,locationId){
  const order=await tx.get('SELECT id,checkout_attempt_key,fulfillment_json,currency,total_cents,status,payment_status,square_order_id FROM orders WHERE id=?',orderId);
  if(!order)throw Error('TURSO_ORDER_NOT_FOUND');
  let fulfillment;try{fulfillment=JSON.parse(order.fulfillment_json);}catch{}
  check(key(order.checkout_attempt_key)&&fulfillment?.squareLocationId===locationId&&order.currency==='USD','CHECKOUT_ORDER_SCOPE_MISMATCH');
  const rows=await tx.all('SELECT product_id,variation_id,external_catalog_id,quantity,unit_price_cents,total_cents FROM order_items WHERE order_id=?',orderId);
  check(rows.every(r=>r.external_catalog_id===r.variation_id&&r.total_cents===r.unit_price_cents*r.quantity),'CHECKOUT_ORDER_SCOPE_MISMATCH');
  const items=normalize(rows.map(r=>({productId:r.product_id,variationId:r.variation_id,catalogObjectId:r.external_catalog_id,quantity:r.quantity,unitPriceCents:r.unit_price_cents})),locationId,order.currency);
  const sum=items.reduce((n,r)=>n+r.quantity*r.unitPriceCents,0);
  check(Number.isSafeInteger(sum)&&sum===order.total_cents,'CHECKOUT_ORDER_SCOPE_MISMATCH');
  return {order,items,fingerprint:JSON.stringify({version:1,attempt:order.checkout_attempt_key,fulfillment,items})};
}
const scopeJoin=' FROM checkout_inventory_scopes s JOIN product_variations v ON v.id=s.variation_id AND v.product_id=s.product_id JOIN products p ON p.id=s.product_id ';
const fresh='s.active=1 AND p.active=1 AND v.active=1 AND v.square_variation_id=v.id AND v.currency=? AND v.price_cents=? AND julianday(s.verified_at)<=julianday(?) AND julianday(s.verified_until)>julianday(?)';
async function scope(tx,item,ts){
  return tx.get('SELECT s.*'+scopeJoin+'WHERE s.product_id=? AND s.variation_id=? AND s.location_id=? AND '+fresh,
    item.productId,item.variationId,item.locationId,item.currency,item.unitPriceCents,ts,ts);
}
async function claimRows(tx,orderId){
  return tx.all('SELECT product_id,variation_id,location_id,quantity,unit_price_cents,currency,merchant_receipt_id,square_readback_id,verified_at FROM checkout_stock_claim_scopes WHERE order_id=? ORDER BY product_id,variation_id',orderId);
}
function rowItems(rows){return normalize(rows.map(r=>({productId:r.product_id,variationId:r.variation_id,locationId:r.location_id,quantity:r.quantity,unitPriceCents:r.unit_price_cents,currency:r.currency})),rows[0]?.location_id,rows[0]?.currency);}
export async function reserveScopedCheckoutInventory(db,{orderId,items:raw,locationId,currency}={}){
  try{
    check(key(orderId),'INVALID_ORDER_ID');
    const supplied=normalize(raw,locationId,currency);
    return await immediate(db,async tx=>{
      const p=await persisted(tx,orderId,locationId);
      check(JSON.stringify(supplied)===JSON.stringify(p.items),'CHECKOUT_STOCK_CLAIM_CONFLICT');
      const prior=await tx.get('SELECT * FROM checkout_stock_claims WHERE order_id=?',orderId);
      if(prior){
        check(prior.scope_version===1&&prior.items_fingerprint===p.fingerprint&&prior.scope_location_id===locationId,'CHECKOUT_STOCK_CLAIM_CONFLICT');
        check(prior.status==='reserved'&&prior.payment_state==='ready','CHECKOUT_CLAIM_NOT_REOPENABLE');
        check(JSON.stringify(rowItems(await claimRows(tx,orderId)))===JSON.stringify(p.items),'CHECKOUT_STOCK_CLAIM_CONFLICT');
        return {valid:true,alreadyReserved:true};
      }
      check(p.order.status==='pending'&&p.order.payment_status==='pending','CHECKOUT_ORDER_NOT_PAYABLE');
      check(orderId.length<=40&&providerAttemptKey(scopedPaymentNote('pay-'+orderId))==='pay-'+orderId,'CHECKOUT_PROVIDER_REFERENCE_INVALID');
      const ts=clock();
      one(await tx.run("INSERT INTO checkout_stock_claims(order_id,status,items_fingerprint,reserved_at,updated_at,scope_version,scope_location_id,payment_key,payment_state) VALUES (?,'reserved',?,?,?,1,?,?,'ready')",orderId,p.fingerprint,ts,ts,locationId,'pay-'+orderId));
      for(const item of p.items){
        // Historical product-wide holds cannot safely be allocated to a size/location.
        const legacy=await tx.get("SELECT 1 AS blocked FROM checkout_stock_claim_items i JOIN checkout_stock_claims c ON c.order_id=i.order_id WHERE i.product_id=? AND c.scope_version=0 AND c.status='reserved' LIMIT 1",item.productId);
        check(!legacy,'LEGACY_STOCK_CLAIM_RECONCILIATION_REQUIRED');
        const s=await scope(tx,item,ts);
        check(s&&s.current_stock>=item.quantity,'INVENTORY_UNAVAILABLE');
        const result=await tx.run('UPDATE checkout_inventory_scopes SET current_stock=current_stock-?,updated_at=? WHERE product_id=? AND variation_id=? AND location_id=? AND current_stock>=? AND active=1',item.quantity,ts,item.productId,item.variationId,locationId,item.quantity);
        check(result?.changes===1,'INVENTORY_UNAVAILABLE');
        one(await tx.run('INSERT INTO checkout_stock_claim_scopes(order_id,product_id,variation_id,location_id,quantity,unit_price_cents,currency,merchant_receipt_id,square_readback_id,verified_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
          orderId,item.productId,item.variationId,locationId,item.quantity,item.unitPriceCents,item.currency,s.merchant_receipt_id,s.square_readback_id,s.verified_at));
      }
      return {valid:true,alreadyReserved:false};
    });
  }catch(e){if(e instanceof Refusal)return {valid:false,code:e.code};throw e;}
}
/** Verify the reservation against the saved order again; atomically fence dispatch.
 * Once dispatching, only independent provider reconciliation may resolve it.
 */
export async function beginScopedPayment(db,{orderId,locationId,squareOrderId}){
  return immediate(db,async tx=>{
    const p=await persisted(tx,orderId,locationId);
    const c=await tx.get('SELECT * FROM checkout_stock_claims WHERE order_id=?',orderId);
    check(c?.scope_version===1&&c.status==='reserved'&&c.payment_state==='ready'&&c.items_fingerprint===p.fingerprint&&c.scope_location_id===locationId&&c.payment_key==='pay-'+orderId,'PAYMENT_RECONCILIATION_REQUIRED');
    check(p.order.status==='pending'&&p.order.payment_status==='pending'&&key(squareOrderId)&&p.order.square_order_id===squareOrderId,'PAYMENT_RECONCILIATION_REQUIRED');
    const lines=await claimRows(tx,orderId);
    check(JSON.stringify(rowItems(lines))===JSON.stringify(p.items),'CHECKOUT_STOCK_CLAIM_CONFLICT');
    const ts=clock();
    for(const item of p.items){
      const row=lines.find(r=>r.product_id===item.productId&&r.variation_id===item.variationId);
      const s=await scope(tx,item,ts);
      check(s&&s.merchant_receipt_id===row.merchant_receipt_id&&s.square_readback_id===row.square_readback_id&&s.verified_at===row.verified_at,'INVENTORY_UNAVAILABLE');
    }
    one(await tx.run("UPDATE checkout_stock_claims SET payment_state='dispatching',updated_at=? WHERE order_id=? AND status='reserved' AND payment_state='ready'",ts,orderId));
    one(await tx.run("UPDATE orders SET status='payment_processing',payment_status='payment_processing',updated_at=? WHERE id=? AND payment_status='pending'",ts,orderId));
    return {paymentKey:c.payment_key};
  });
}
const issuerDeclines=new Set(['CARD_DECLINED','GENERIC_DECLINE','CVV_FAILURE','CARD_DECLINED_CALL_ISSUER','CARD_DECLINED_VERIFICATION_REQUIRED','ADDRESS_VERIFICATION_FAILURE','INVALID_EXPIRATION','INSUFFICIENT_FUNDS']);
/** Adapt #73: only an explicit issuer decline, with no payment object, is terminal.
 * A timeout, 429, 5xx, malformed body, auth error or mixed errors retains the hold.
 */
export function isScopedDefinitiveDecline(result){
  return [400,402].includes(result?.status)&&result.ok===false&&!result.json?.payment&&
    Array.isArray(result.json?.errors)&&result.json.errors.length>0&&
    result.json.errors.every(e=>e.category==='PAYMENT_METHOD_ERROR'&&issuerDeclines.has(e.code));
}
export async function releaseScopedDefinitiveDecline(db,{orderId,paymentKey,result}){
  if(!isScopedDefinitiveDecline(result))return false;
  return releaseScopedTerminal(db,{orderId,paymentKey,reason:'square_issuer_declined'});
}
export async function releaseScopedVerifiedTerminalPayment(db,{orderId,payment,providerVerified=false}){
  if(providerVerified!==true||!['FAILED','CANCELED'].includes(payment?.status)||!key(payment?.id))return false;
  const paymentKey=providerAttemptKey(payment.note);
  if(!paymentKey)return false;
  return releaseScopedTerminal(db,{orderId,paymentKey,payment,reason:'square_terminal_readback'});
}
async function releaseScopedTerminal(db,{orderId,paymentKey,reason,payment}){
  return immediate(db,async tx=>{
    const c=await tx.get('SELECT * FROM checkout_stock_claims WHERE order_id=?',orderId);
    if(c?.scope_version!==1||c.status!=='reserved'||c.payment_state!=='dispatching'||c.payment_key!==paymentKey)return false;
    const p=await persisted(tx,orderId,c.scope_location_id);
    check(c.items_fingerprint===p.fingerprint&&p.order.payment_status==='payment_processing','PAYMENT_RECONCILIATION_REQUIRED');
    if(payment)check(payment.order_id===p.order.square_order_id&&payment.location_id===c.scope_location_id&&payment.reference_id===orderId&&payment.amount_money?.amount===p.order.total_cents&&payment.amount_money?.currency==='USD','SQUARE_CAPTURE_SCOPE_MISMATCH');
    const lines=await claimRows(tx,orderId);
    check(JSON.stringify(rowItems(lines))===JSON.stringify(p.items),'CHECKOUT_STOCK_CLAIM_CONFLICT');
    const ts=clock();
    for(const r of lines){
      one(await tx.run('UPDATE checkout_inventory_scopes SET current_stock=current_stock+?,updated_at=? WHERE product_id=? AND variation_id=? AND location_id=? AND merchant_receipt_id=? AND square_readback_id=? AND verified_at=?',r.quantity,ts,r.product_id,r.variation_id,r.location_id,r.merchant_receipt_id,r.square_readback_id,r.verified_at));
    }
    one(await tx.run("UPDATE checkout_stock_claims SET status='released',payment_state='declined',released_at=?,release_reason=?,updated_at=? WHERE order_id=? AND status='reserved' AND payment_state='dispatching'",ts,reason,ts,orderId));
    one(await tx.run("UPDATE orders SET status='payment_failed',payment_status='payment_failed',updated_at=? WHERE id=? AND payment_status='payment_processing'",ts,orderId));
    return true;
  });
}
/** Existing atomic finalizer calls this inside its own transaction. */
export async function scopedCaptureLines(tx,orderId,claim,payment){
  const p=await persisted(tx,orderId,claim.scope_location_id);
  check(claim.items_fingerprint===p.fingerprint&&payment.idempotencyKey===claim.payment_key&&providerAttemptKey(payment.providerNote)===claim.payment_key&&
    payment.locationId===claim.scope_location_id&&payment.squareOrderId===p.order.square_order_id&&
    payment.referenceId===orderId&&key(p.order.square_order_id)&&
    ((claim.status==='reserved'&&claim.payment_state==='dispatching')||(claim.status==='committed'&&claim.payment_state==='completed')),'SQUARE_CAPTURE_SCOPE_MISMATCH');
  const lines=await claimRows(tx,orderId);
  check(JSON.stringify(rowItems(lines))===JSON.stringify(p.items),'CHECKOUT_STOCK_CLAIM_CONFLICT');
  return lines;
}

/** No ad-hoc lines, substitutions, mismatched location, amount or currency. */
export function verifyScopedProviderOrder(order,{orderId,squareOrderId,locationId,cents,rawLines}){
  if(!order||order.id!==squareOrderId||order.reference_id!==orderId||order.location_id!==locationId||
    order.total_money?.amount!==cents||order.total_money?.currency!=='USD'||!Array.isArray(order.line_items)||
    !Array.isArray(rawLines)||!rawLines.length||order.line_items.length!==rawLines.length)return false;
  const expected=new Map();
  for(const r of rawLines){
    if(!key(r.external_catalog_id)||!positive(r.quantity)||!positive(r.unit_price_cents)||
      r.total_cents!==r.quantity*r.unit_price_cents||expected.has(r.external_catalog_id))return false;
    expected.set(r.external_catalog_id,r);
  }
  for(const l of order.line_items){
    const r=expected.get(l.catalog_object_id);
    if(!r||l.quantity!==String(r.quantity)||l.base_price_money?.amount!==r.unit_price_cents||
      l.base_price_money?.currency!=='USD'||l.total_money?.amount!==r.total_cents||l.total_money?.currency!=='USD')return false;
    expected.delete(l.catalog_object_id);
  }
  return expected.size===0;
}
