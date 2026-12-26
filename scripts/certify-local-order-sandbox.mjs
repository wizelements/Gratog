#!/usr/bin/env node
/**
 * Isolated first-party order creation sandbox using a disposable local MongoDB
 * replica set. NO Square token or live merchant credentials; NEVER sends
 * payments. Tests true HTTP route/server persistence, not mocked API calls.
 */
import { createClient } from '@libsql/client';
import { isAbsolute } from 'node:path';
import { MongoClient } from 'mongodb';
import { randomUUID, createHmac } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';

const url = process.env.BASE_URL || 'http://127.0.0.1:3333';
const mongoUri = process.env.MONGODB_URI || '';
if (!/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27017\//.test(mongoUri)) {
  throw new Error('Refusing order sandbox outside disposable local MongoDB');
}
const path = process.env.TOG_DISPOSABLE_REQUEST_DB;
if (!path || !isAbsolute(path) || !path.endsWith('/requests.db') || /[?#]/.test(path) ||
    process.env.VERCEL_ENV || process.env.TURSO_DATABASE_URL || process.env.TURSO_AUTH_TOKEN ||
    process.env.TURSO_STAGING_DATABASE_URL || process.env.TURSO_STAGING_AUTH_TOKEN ||
    process.env.SQUARE_ENVIRONMENT !== 'sandbox' || process.env.NODE_ENV !== 'development' ||
    url !== 'http://127.0.0.1:3333') throw Error('Disposable request database and loopback required');
const requestDb=createClient({url:'file:'+path});
async function requestRows(id) {
  const rs=await requestDb.execute({sql:'SELECT payload FROM tog_order_requests WHERE id=?',args:[id]});
  return rs.rows.map(row=>JSON.parse(row.payload));
}
const results = [];
const check = (name, pass, data = {}) => {
  results.push({ name, pass: Boolean(pass), ...data });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(data)}`);
  if (!pass) throw new Error(`Local sandbox failed: ${name}`);
};
async function post(path, payload, headers={}) {
  if (!url.startsWith('http://127.0.0.1:3333')) throw new Error('Remote checkout forbidden');
  const response = await fetch(url + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 10_000 });
const evidence = { kind: 'first-party-isolated-libsql-legacy-mongo-real-http', tests: results, pass: false, started: new Date().toISOString() };
try {
  await client.connect();
  const db = client.db();
  await db.collection('orders').deleteMany({ source: 'qa-isolated-sandbox' });
  await db.collection('unified_products').deleteMany({ source: 'qa-isolated-sandbox' });
  await db.collection('customers').deleteMany({ email: /@qa-sandbox\.invalid$/ });
  await db.collection('idempotency_keys').deleteMany({ key: /^tog-sbx-/ });
  await db.collection('inventory').deleteMany({ source: 'qa-isolated-sandbox' });

  // Current approved merchant fixtures. Never insert retired drink SKUs into
  // a positive order test: strict menu enforcement MUST reject those.
  await db.collection('unified_products').insertMany([
    {
      id:'qa-sbx-calm-waters',slug:'calm-waters',name:'Calm Waters',
      source:'qa-isolated-sandbox',price:11.99,priceCents:1199,
      squareEcomAvailable:true,inStock:true,marketPickupOnly:false,
      variations:[{id:'qa-sbx-calm-16oz',name:'16oz bottle',priceCents:1199}],
    },
    {
      id:'qa-sbx-kissed-by-gods',slug:'kissed-by-gods',name:'Kissed by Gods',
      source:'qa-isolated-sandbox',price:11.99,priceCents:1199,
      inStock:true,marketPickupOnly:true,preorderOnly:true,
      variations:[{id:'qa-sbx-kissed-16oz',name:'16oz bottle',priceCents:1199}],
    },
    {
      id:'qa-sbx-herbal-vibe',slug:'herbal-vibe',name:'Herbal Vibe',
      source:'qa-isolated-sandbox',price:15.99,priceCents:1599,
      inStock:true,marketPickupOnly:false,
      variations:[{id:'qa-sbx-herbal-16oz',name:'16oz bottle',priceCents:1599}],
    },
    {
      id:'qa-sbx-melon-rita',slug:'melon-rita',name:'Melon Rita',
      source:'qa-isolated-sandbox',price:11.99,priceCents:1199,
      inStock:false,marketPickupOnly:false,preorderOnly:true,
      variations:[{id:'qa-sbx-melon-16oz',name:'16oz bottle',priceCents:1199}],
    },
  ]);
  // Physical count negative means no charge. A customer may still submit
  // a separate explicit future-batch request, which collects no payment.
  await db.collection('inventory').insertOne({
    productId:'qa-sbx-herbal-vibe',currentStock:-6,source:'qa-isolated-sandbox',
  });

  const baseCart=[{productId:'qa-sbx-calm-waters',variationId:'qa-sbx-calm-16oz',quantity:1,price:0.01}];
  const preview=await post('/api/cart/price',{
    lines:[{variationId:'qa-sbx-calm-16oz',qty:1,price:0.01}],
  });
  check('Current-menu Calm Waters is server-priced $11.99 despite client penny',
    preview.status===200&&preview.data.pricing?.subtotalCents===1199,
    {status:preview.status,cents:preview.data.pricing?.subtotalCents});

  const outdated=await post('/api/orders/create',{
    customer:{name:'QA Sandbox',email:'retired@qa-sandbox.invalid'},
    cart:[{productId:'qa-sbx-calm-waters',variationId:'qa-sbx-calm-16oz',quantity:1,
      name:'Peach Lemonade',price:0.01}],
    fulfillmentType:'shipping',
    shippingAddress:{street:'123 Example',city:'Atlanta',state:'GA',zip:'30303'},
    shippingMethod:'standard',
  },{'Idempotency-Key':`tog-sbx-${randomUUID()}`});
  // A forged name on a legitimate product ID is handled by server-owned
  // catalog identity, which is why only authoritative product records count.
  check('Forged client price and product name cannot change server catalog identity',
    outdated.status===200&&outdated.data.order?.items?.[0]?.name==='Calm Waters',
    {status:outdated.status,canonicalName:outdated.data.order?.items?.[0]?.name});

  const invalidGeorgia=await post('/api/orders/create',{
    customer:{name:'QA Sandbox',email:'outstate@qa-sandbox.invalid'},
    cart:baseCart,fulfillmentType:'shipping',
    shippingAddress:{street:'123 Test Street',city:'New York',state:'NY',zip:'10001'},
    shippingMethod:'standard',
  },{'Idempotency-Key':`tog-sbx-${randomUUID()}`});
  check('Out-of-state shipping is blocked before order',
    invalidGeorgia.status===422&&invalidGeorgia.data.code==='GEORGIA_ONLY',
    {status:invalidGeorgia.status});

  const restricted=await post('/api/orders/create',{
    customer:{name:'QA Sandbox',email:'restricted@qa-sandbox.invalid'},
    cart:[{productId:'qa-sbx-kissed-by-gods',variationId:'qa-sbx-kissed-16oz',quantity:1}],
    fulfillmentType:'shipping',
    shippingAddress:{street:'123 Example',city:'Atlanta',state:'GA',zip:'30303'},
    shippingMethod:'standard',
  },{'Idempotency-Key':`tog-sbx-${randomUUID()}`});
  check('Merchant-marked market-exclusive item cannot be shipped',
    restricted.status===422&&restricted.data.code==='MARKET_PICKUP_REQUIRED',
    {status:restricted.status,code:restricted.data.code});

  const herbalPreview=await post('/api/cart/price',{
    lines:[{variationId:'qa-sbx-herbal-16oz',qty:1,price:0.01}],
  });
  check('Herbal Vibe is never charged a stale price instead of $15.99',
    herbalPreview.status===200&&herbalPreview.data.pricing?.subtotalCents===1599,
    {status:herbalPreview.status,cents:herbalPreview.data.pricing?.subtotalCents});

  const base={
    customer:{name:'QA Sandbox',email:'order@qa-sandbox.invalid'},
    cart:baseCart,fulfillmentType:'shipping',
    shippingAddress:{street:'123 Example Street',city:'Atlanta',state:'GA',zip:'30303'},
    shippingMethod:'standard',
    deliveryTip:99,subtotal:0.01,total:0.01,source:'qa-isolated-sandbox',
  };
  const idem=`tog-sbx-${randomUUID()}`;
  const created=await post('/api/orders/create',base,{'Idempotency-Key':idem});
  check('Isolated database creates a GA order with authoritative price',
    created.status===200&&created.data.success===true&&
      created.data.order?.pricing?.total===20.98,
    {status:created.status,total:created.data.order?.pricing?.total});
  const orderId=created.data.order.id;
  check('Created guest order receives signed payment authorization',
    Boolean(created.data.order.orderAccessToken));
  const repeat=await post('/api/orders/create',base,{'Idempotency-Key':idem});
  check('Identical idempotency key returns the same order',
    repeat.status===200&&repeat.data.order?.id===orderId,
    {status:repeat.status});
  const stored=await db.collection('orders').findOne({id:orderId});
  check('Unpaid order has not consumed stock, charged or awarded rewards',
    stored?.subtotalCents===1199&&stored?.totalCents===2098&&
      stored?.deliveryTipCents===0&&!stored?.squarePaymentId&&
      !stored?.inventoryConsumedAt,
    {subtotalCents:stored?.subtotalCents,totalCents:stored?.totalCents});

  const herbalBody={
    ...base,customer:{name:'QA Sandbox',email:'herbal@qa-sandbox.invalid'},
    cart:[{productId:'qa-sbx-herbal-vibe',variationId:'qa-sbx-herbal-16oz',quantity:1}],
  };
  const herbal=await post('/api/orders/create',herbalBody,{
    'Idempotency-Key':`tog-sbx-${randomUUID()}`
  });
  check('Herbal Vibe 16oz creates a server-priced $15.99 order',
    herbal.status===200&&herbal.data.order?.pricing?.subtotal===15.99,
    {status:herbal.status});
  const rejectedPayment=await post('/api/payments',{
    sourceId:'cnon:card-nonce-ok',amountCents:2488,
    orderId:herbal.data.order.id,
    orderAccessToken:herbal.data.order.orderAccessToken,
  });
  check('Negative stock blocks payment before any Square charge',
    rejectedPayment.status===409&&rejectedPayment.data.code==='INVENTORY_UNAVAILABLE',
    {status:rejectedPayment.status,code:rejectedPayment.data.code});
  const unpaid=await db.collection('orders').findOne({id:herbal.data.order.id});
  check('Blocked payment leaves pending order without Square payment',
    !unpaid?.squarePaymentId&&unpaid?.paymentStatus==='pending');

  const futureOrder={
    ...base,customer:{name:'QA Sandbox',email:'future@qa-sandbox.invalid'},
    cart:[{productId:'qa-sbx-melon-rita',variationId:'qa-sbx-melon-16oz',quantity:1}],
    fulfillmentType:'pickup_market',
    pickup:{locationId:'serenbe',date:'2026-11-07'},
    shippingAddress:undefined,shippingMethod:undefined,
  };
  const noConsent=await post('/api/orders/create',futureOrder,{
    'Idempotency-Key':`tog-sbx-${randomUUID()}`
  });
  check('Payable preorder order without acknowledgement is rejected',
    noConsent.status===422&&noConsent.data.code==='PREORDER_ACKNOWLEDGEMENT_REQUIRED',
    {status:noConsent.status,code:noConsent.data.code});
  const confirmedFuture=await post('/api/orders/create',{
    ...futureOrder,preorderAcknowledged:true,preorderTermsVersion:'2026-10-31',
  },{'Idempotency-Key':`tog-sbx-${randomUUID()}`});
  check('Acknowledged future-batch preorder stores merchant-selected pickup details',
    confirmedFuture.status===200&&confirmedFuture.data.order?.items?.[0]?.isPreorder===true,
    {status:confirmedFuture.status,code:confirmedFuture.data.code});
  const confirmedStored=await db.collection('orders').findOne({id:confirmedFuture.data.order.id});
  check('Confirmed future preorder preserves consent but remains unpaid',
    confirmedStored?.preorderAcknowledged===true&&
      confirmedStored?.preorderTermsVersion==='2026-10-31'&&
      !confirmedStored?.squarePaymentId);

  // Out-of-stock customer preorder request: real POST and Mongo persistence,
  // selected fulfillment, explicit terms and no payment authority.
  const futureRequestId=randomUUID();
  const preorderPayload={
    requestId:futureRequestId,product:'melon-rita',quantity:2,
    customer:{name:'Isolated QA',email:'preorder@qa-sandbox.invalid'},
    fulfillmentType:'pickup_market',
    pickup:{locationId:'serenbe',date:'2026-11-07'},
    preorderAcknowledged:true,preorderTermsVersion:'2026-10-31',
    confirmedFulfillment:true,
  };
  const missingConsent=await post('/api/preorder-requests',{
    ...preorderPayload,preorderAcknowledged:false,
  });
  check('Request without preorder acknowledgement is rejected',
    missingConsent.status===422&&missingConsent.data.code==='PREORDER_ACKNOWLEDGEMENT_REQUIRED',
    {status:missingConsent.status});
  const placedRequest=await post('/api/preorder-requests',preorderPayload);
  check('Confirmed-method preorder request persists with zero charge',
    placedRequest.status===201&&placedRequest.data.success===true&&
      placedRequest.data.paymentStatus==='not_charged',
    {status:placedRequest.status,payment:placedRequest.data.paymentStatus});
  check('No mock or absent email provider is represented as a delivered customer acknowledgement',
    placedRequest.data.customerEmailStatus==='unavailable',
    {customerEmailStatus:placedRequest.data.customerEmailStatus});
  const storedPreorder=await db.collection('preorder_requests').findOne({
    _id:placedRequest.data.requestId,
  });
  check('Persisted request has chosen method, consent and no false capacity',
    storedPreorder?.productSlug==='melon-rita'&&storedPreorder?.quantity===2&&
      storedPreorder?.pickup?.locationId==='serenbe'&&
      storedPreorder?.preorderAcknowledged===true&&
      storedPreorder?.capacityReserved===false&&
      storedPreorder?.paymentStatus==='not_charged'&&!storedPreorder?.squarePaymentId);
  check('Contact attempt status is persisted and never marked delivered without a provider',
    storedPreorder?.customerContact?.email?.status==='unavailable' &&
    storedPreorder?.customerContact?.email?.deliveryVerified===false &&
    !storedPreorder?.customerContact?.email?.messageId,
    {customerEmailStatus:storedPreorder?.customerContact?.email?.status});
  const outboundRows=await db.collection('email_sends').find({
    'metadata.preorderRequestId':placedRequest.data.requestId,
  }).toArray();
  check('Acknowledgement email attempt is traced to request without sending mock email externally',
    outboundRows.length===1 && outboundRows[0].provider==='mock',
    {emails:outboundRows.length,provider:outboundRows[0]?.provider});
  const retryRequest=await post('/api/preorder-requests',preorderPayload);
  check('Same request ID cannot create duplicate order or charge',
    retryRequest.status===200&&retryRequest.data.requestId===placedRequest.data.requestId&&
      (await db.collection('preorder_requests').countDocuments({
        'customer.email':'preorder@qa-sandbox.invalid',
      }))===1);
  check('Idempotency retry does not send duplicate customer acknowledgements',
    (await db.collection('email_sends').countDocuments({
      'metadata.preorderRequestId':placedRequest.data.requestId,
    }))===1);
  const changed=await post('/api/preorder-requests',{...preorderPayload,quantity:3});
  check('Changed preorder cannot silently reuse same request ID',
    changed.status===409&&changed.data.code==='IDEMPOTENCY_CONFLICT');
  const outOfState=await post('/api/preorder-requests',{
    ...preorderPayload,requestId:randomUUID(),fulfillmentType:'shipping',
    address:{street:'123 Example',city:'New York',state:'NY',zip:'10001'},
    shippingMethod:'pending_verified_quote',
  });
  check('Out-of-state preorder shipping request is refused',
    outOfState.status===422&&outOfState.data.code==='GEORGIA_ONLY',
    {status:outOfState.status,code:outOfState.data.code});

  // SIGNED Resend webhook integration, disposable DB and no external email.
  // Test both provider delivery and failure escalation; never accept unsigned
  // callbacks or promote 'sent_to_provider' to delivered without real evidence.
  const webhookMockId='qa-provider-'+randomUUID();
  await db.collection('preorder_requests').insertOne({
    _id:'preorder_request_qa_webhook_'+randomUUID(),
    customer:{email:'preorder@qa-sandbox.invalid'},
    productSlug:'melon-rita',
    productName:'Melon Rita',
    customerContact:{email:{status:'sent_to_provider',messageId:webhookMockId,deliveryVerified:false}},
    paymentStatus:'not_charged',
  });
  const eventPayload=JSON.stringify({
    type:'email.delivered',data:{email_id:webhookMockId,to:'preorder@qa-sandbox.invalid'},
  });
  const sig=createHmac('sha256',process.env.RESEND_WEBHOOK_SECRET||'not-configured')
    .update(eventPayload).digest('hex');
  const fakeEvent=await fetch(url+'/api/webhooks/resend',{
    method:'POST',headers:{'Content-Type':'application/json',
      'resend-signature':'bogus','svix-id':'qa-unsigned-'+randomUUID()},
    body:eventPayload,
  });
  check('Webhook without a correct signature is rejected before modifying customer records',
    fakeEvent.status===401,{status:fakeEvent.status});
  const eventKey='qa-delivery-'+randomUUID();
  const acceptedEvent=await fetch(url+'/api/webhooks/resend',{
    method:'POST',headers:{'Content-Type':'application/json',
      'resend-signature':sig,'svix-id':eventKey},body:eventPayload,
  });
  check('Valid signed provider delivery event is accepted',
    acceptedEvent.status===200,{status:acceptedEvent.status});
  const deliveredRecord=await db.collection('preorder_requests').findOne({
    'customerContact.email.messageId':webhookMockId,
  });
  check('Signed provider delivery changes preorder status to delivered',
    deliveredRecord?.customerContact?.email?.status==='delivered'&&
      deliveredRecord?.customerContact?.email?.deliveryVerified===true,
    {status:deliveredRecord?.customerContact?.email?.status});
  const duplicate=await fetch(url+'/api/webhooks/resend',{
    method:'POST',headers:{'Content-Type':'application/json',
      'resend-signature':sig,'svix-id':eventKey},body:eventPayload,
  });
  const duplicateResult=await duplicate.json();
  check('Webhook replay is deduplicated without a second status mutation',
    duplicate.status===200&&duplicateResult.duplicate===true,
    {status:duplicate.status});
  const bounceBody=JSON.stringify({
    type:'email.bounced',data:{email_id:webhookMockId,to:'preorder@qa-sandbox.invalid'},
  });
  const bounceSig=createHmac('sha256',process.env.RESEND_WEBHOOK_SECRET||'not-configured')
    .update(bounceBody).digest('hex');
  const bounced=await fetch(url+'/api/webhooks/resend',{
    method:'POST',headers:{'Content-Type':'application/json',
      'resend-signature':bounceSig,'svix-id':'qa-bounce-'+randomUUID()},body:bounceBody,
  });
  check('Signed bounce event is accepted and flagged as non-delivery',
    bounced.status===200,{status:bounced.status});
  const bouncedRecord=await db.collection('preorder_requests').findOne({
    'customerContact.email.messageId':webhookMockId,
  });
  check('Bounce supersedes delivered state and requires merchant follow-up',
    bouncedRecord?.customerContact?.email?.status==='bounced'&&
      bouncedRecord?.customerContact?.email?.deliveryVerified===false,
    {status:bouncedRecord?.customerContact?.email?.status});
  check('Undeliverable preorder email creates a durable merchant follow-up alert',
    (await db.collection('owner_alert_queue').countDocuments({
      sourceEventId:`preorder-contact:${webhookMockId}:bounced`,
    }))===1);



  // Unified NON-MARKET request: actual HTTP, two products, persisted libSQL
  // order, no Square payment or capacity claim.
  const nonmarketRequest={
    requestId:randomUUID(),
    items:[{slug:'apg',quantity:2,priceCents:1,expectedUnitPriceCents:1299},
      {slug:'herbal-vibe',quantity:1,priceCents:1,expectedUnitPriceCents:1599}],
    customer:{name:'Isolated QA',email:'multi@qa-sandbox.invalid'},
    fulfillmentType:'pickup',pickup:{locationId:'browns-mill',date:(() => {
      // Always choose an upcoming Monday; fixed 2026-11-02 expires as time passes.
      const next=new Date();
      next.setUTCHours(12,0,0,0);
      const days=(1-next.getUTCDay()+7)%7 || 7;
      next.setUTCDate(next.getUTCDate()+days);
      return next.toISOString().slice(0,10);
    })()},
    preorderAcknowledged:true,preorderTermsVersion:'2026-10-31',confirmedFulfillment:true,
  };
  const nonmarketNoAck=await post('/api/order-requests',{...nonmarketRequest,preorderAcknowledged:false});
  check('Nonmarket order requests require explicit customer acknowledgement',
    nonmarketNoAck.status===422&&nonmarketNoAck.data.code==='ACKNOWLEDGEMENT_REQUIRED');
  const stale=await post('/api/order-requests',{...nonmarketRequest, items:[{...nonmarketRequest.items[0],expectedUnitPriceCents:1099}]});
  check('Stale estimate requires review',stale.status===422 && stale.data.code==='PRICE_CHANGED');
  const size=await post('/api/order-requests',{...nonmarketRequest,items:[{slug:'kissed-by-gods',quantity:1,size:'64 oz',expectedUnitPriceCents:4796}]});
  check('Unsupported size cannot become the standard bottle',size.status===422 && size.data.code==='SIZE_REQUIRES_INQUIRY');
  const marketOnly=await post('/api/order-requests',{...nonmarketRequest,items:[{slug:'kissed-by-gods',quantity:1,expectedUnitPriceCents:1199}]});
  check('Market-only drinks cannot be converted to Browns Mill pickup',marketOnly.status===422 && marketOnly.data.code==='MARKET_FLOW_REQUIRED');
  for (const [label,line,code] of [
    ['Market-only item without market flags',{slug:'calm-waters',quantity:1,expectedUnitPriceCents:1199},'MARKET_FLOW_REQUIRED'],
    ['Unsupported variation on a standard request',{slug:'apg',quantity:1,size:'64oz',expectedUnitPriceCents:1299},'SIZE_REQUIRES_INQUIRY'],
    ['Missing displayed estimate',{slug:'herbal-vibe',quantity:1},'PRICE_REVIEW_REQUIRED'],
    ['Cross-channel price conflict',{slug:'herbal-vibe',quantity:1,expectedUnitPriceCents:1499},'PRICE_CHANGED']
  ]) {
    const rejected=await post('/api/order-requests',{...nonmarketRequest,requestId:randomUUID(),items:[line]});
    check(label+' is refused before storage',rejected.status===422 && rejected.data.code===code);
  }
  for(const [label,fulfillmentType,extra] of [
    ['Foreign delivery country','delivery',{country:'CA'}],
    ['Conflicting shipping countries','shipping',{country:'Canada',countryCode:'US'}],
    ['Non-Georgia ZIP','delivery',{zip:'10001'}],
    ['Conflicting state','shipping',{state:'AL'}],
  ]){
    const requestId=randomUUID();
    const rejected=await post('/api/order-requests',{...nonmarketRequest,requestId,
      fulfillmentType,pickup:undefined,deliveryTimeSlot:'12-15',
      address:{street:'123 Example Street',city:'Atlanta',state:'GA',zip:'30315',...extra}},
      {'x-real-ip':'192.0.2.'+(extra.countryCode?81:extra.country?82:extra.zip?83:84)});
    check(label+' blocked before persistence',rejected.status===422&&rejected.data.code==='GEORGIA_ONLY'&&
      await db.collection('nonmarket_order_requests').countDocuments({requestId})===0,{status:rejected.status,code:rejected.data.code});
  }
  const multi=await post('/api/order-requests',nonmarketRequest);
  check('Saved 2-product nonmarket request stays unpaid',
    multi.status===201&&multi.data.success===true&&multi.data.paymentStatus==='not_charged'&&
      multi.data.merchandiseTotalCents===4197&&multi.data.items?.[0]?.unitPriceCents===1299&&multi.data.items?.[1]?.unitPriceCents===1599,
    {status:multi.status,total:multi.data.merchandiseTotalCents});
  const multiRecord=(await requestRows(multi.data.requestId))[0];
  check('Nonmarket libSQL record includes all merchant-priced cart lines and prevents phantom reservation',
    multiRecord?.items?.length===2&&multiRecord?.items?.[0]?.unitPriceCents===1299&&
      multiRecord?.items?.[1]?.unitPriceCents===1599&&multiRecord?.capacityReserved===false&&
      multiRecord?.paymentStatus==='not_charged'&&!multiRecord?.squarePaymentId);
  check('No unconfigured Square Text Us page is represented as verified',
    multi.data.squareTextUsPage===null);
  const websiteMessage={
    requestId:multi.data.requestId,messageId:randomUUID(),
    email:'multi@qa-sandbox.invalid',
    message:'Can you confirm how Browns Mill pickup works for this order?',
  };
  const messageHeaders={'x-forwarded-for':'192.0.2.92'};
  const firstMessage=await post('/api/order-requests/message',websiteMessage,messageHeaders);
  check('Customer website message is stored against the saved order reference',
    firstMessage.status===201&&firstMessage.data.success===true&&
      firstMessage.data.delivery==='merchant_inbox'&&firstMessage.data.squareSmsSent===false,
    {status:firstMessage.status,delivery:firstMessage.data.delivery});
  const savedMessage=(await requestRows(multi.data.requestId))[0];
  check('Real libSQL readback shows message without any paid or reserved state',
    savedMessage?.customerMessages?.length===1&&
      savedMessage.customerMessages[0].message===websiteMessage.message&&
      savedMessage.paymentStatus==='not_charged'&&savedMessage.capacityReserved===false);
  const messageRetry=await post('/api/order-requests/message',websiteMessage,messageHeaders);
  check('Repeating website message ID is idempotent and does not notify twice',
    messageRetry.status===200&&messageRetry.data.duplicate===true&&
      ((await requestRows(multi.data.requestId))[0])?.customerMessages?.length===1);
  const forgedCustomer=await post('/api/order-requests/message',{
    ...websiteMessage,messageId:randomUUID(),email:'not-customer@qa-sandbox.invalid',
  },messageHeaders);
  check('Wrong email cannot append message to another customer order',
    forgedCustomer.status===404&&
      ((await requestRows(multi.data.requestId))[0])?.customerMessages?.length===1);
  const multiDuplicate=await post('/api/order-requests',nonmarketRequest);
  check('Idempotent nonmarket retry returns original request without a second email',
    multiDuplicate.status===200&&multiDuplicate.data.requestId===multi.data.requestId&&
    JSON.stringify(multiDuplicate.data.items)===JSON.stringify(multi.data.items)&&multiDuplicate.data.merchandiseTotalCents===4197&&
    (await requestRows(multi.data.requestId)).length===1 &&
    multiRecord.customerContact.email.status==='unavailable' &&
    (await requestRows(multi.data.requestId))[0].customerContact.email.attemptedAt===multiRecord.customerContact.email.attemptedAt &&
    (await db.collection('email_sends').countDocuments({'metadata.preorderRequestId':multi.data.requestId}))===0);
  check('No unauthorized read of the merchant inbox',
    (await fetch(url+'/api/admin/nonmarket-order-requests',{redirect:'manual'})).status===401);
  const contact={requestId:randomUUID(),name:'Isolated QA',email:'multi@qa-sandbox.invalid',
    subject:'Market availability',message:'Gracious Roots at Serenbe Farmers Market?'};
  const submitted=await post('/api/contact',contact);
  const again=await post('/api/contact',contact);
  const readback=await requestDb.execute({sql:'SELECT message,notification_status FROM tog_contact_messages WHERE id=?',args:[contact.requestId]});
  check('Unpaid market inquiry is saved once without a customer notification', submitted.status===200 &&
    again.status===200 && submitted.data.id===contact.requestId && readback.rows.length===1 &&
    readback.rows[0].message===contact.message && readback.rows[0].notification_status==='unavailable');
  check('Changed contact retry is rejected',(await post('/api/contact',{...contact,message:'Different inquiry'})).status===409);
  const multiChanged=await post('/api/order-requests',{
    ...nonmarketRequest,items:[{slug:'apg',quantity:3,expectedUnitPriceCents:1299}],
  });
  check('Changed cart cannot silently reuse existing request ID',
    multiChanged.status===409&&multiChanged.data.code==='IDEMPOTENCY_CONFLICT');
  const multiMarket=await post('/api/order-requests',{
    ...nonmarketRequest,requestId:randomUUID(),pickup:{locationId:'serenbe',date:'2026-11-02'},
  });
  check('Market pickup is rejected from nonmarket Square Messages pathway',
    multiMarket.status===422&&multiMarket.data.code==='MARKET_FLOW_REQUIRED');
  const multiRetired=await post('/api/order-requests',{
    ...nonmarketRequest,requestId:randomUUID(),items:[{slug:'peach-lemonade',quantity:1}],
  });
  check('Retired items cannot be submitted into Square Messages cart',
    multiRetired.status===422&&multiRetired.data.code==='ITEM_NOT_APPROVED');
  const multiFlorida=await post('/api/order-requests',{
    ...nonmarketRequest,requestId:randomUUID(),fulfillmentType:'delivery',
    address:{street:'123 Example',city:'Miami',state:'FL',zip:'33101'},deliveryTimeSlot:'12-15',
  });
  check('Nonmarket delivery requests refuse out-of-Georgia destinations',
    multiFlorida.status===422&&multiFlorida.data.code==='GEORGIA_ONLY');

  evidence.pass = true;
} catch (err) {
  evidence.error = String(err?.message || err).slice(0,250);
} finally {
  requestDb.close();
  evidence.completed = new Date().toISOString();
  evidence.testsPassed = results.filter(x => x.pass).length;
  evidence.testsTotal = results.length;
  try {
    // Test artifacts exist outside Mongo; dispose all QA data after readback.
    await client.db().collection('orders').deleteMany({ source:'qa-isolated-sandbox' });
    await client.db().collection('fresh_batch_requests').deleteMany({ email: /@qa-sandbox\.invalid$/ });
    await client.db().collection('customers').deleteMany({ email: /@qa-sandbox\.invalid$/ });
    await client.db().collection('unified_products').deleteMany({ source:'qa-isolated-sandbox' });
    await client.db().collection('inventory').deleteMany({ source:'qa-isolated-sandbox' });
    await client.db().collection('nonmarket_order_requests').deleteMany({ 'customer.email': /@qa-sandbox\\.invalid$/ });
    await client.db().collection('preorder_requests').deleteMany({ 'customer.email': /@qa-sandbox\\.invalid$/ });
    await client.db().collection('email_sends').deleteMany({ customerEmail: 'preorder@qa-sandbox.invalid' });
    await client.db().collection('idempotency_keys').deleteMany({ key: /^tog-sbx-/ });
    await client.close();
  } catch { evidence.cleanup = 'failed; disposable DB is destroyed with CI container'; }
  mkdirSync('test-results',{recursive:true});
  writeFileSync('test-results/isolated-order-sandbox.json',JSON.stringify(evidence,null,2));
  console.log('ISOLATED_ORDER_RESULT',JSON.stringify({passed:evidence.pass,tests:evidence.testsTotal,passedTests:evidence.testsPassed,error:evidence.error}));
  if(!evidence.pass)process.exitCode=1;
}
