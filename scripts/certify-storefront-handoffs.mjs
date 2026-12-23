// Exercise only the existing job's disposable loopback server, without credentials.
// The production database and provider code are untouched.
import { chromium, expect as playwrightExpect } from '@playwright/test';
// Cold Next development routes compile on first navigation. Give assertions
// the same deadline as page actions, while requiring the exact field values.
const expect = playwrightExpect.configure({timeout:45000});
import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:3333';
const env=process.env;

const forbidden=['VERCEL','VERCEL_ENV','TURSO_DATABASE_URL','TURSO_AUTH_TOKEN','TURSO_STAGING_AUTH_TOKEN',
  'TURSO_STAGING_DATABASE_URL','RESEND_API_KEY','SQUARE_ACCESS_TOKEN','SQUARE_PRODUCTION_ACCESS_TOKEN'];
if(env.BASE_URL!==origin || env.NODE_ENV!=='development' || env.SQUARE_ENVIRONMENT!=='sandbox' ||
   !/^mongodb:\/\/127\.0\.0\.1:27017\/tog_order_sandbox(?:\?|$)/.test(env.MONGODB_URI||'') ||
   env.MONGO_URL!==env.MONGODB_URI || forbidden.some(key=>env[key]) || !env.GITHUB_ACTIONS) {
  throw Error('Isolated CI loopback required');
}
const browser=await chromium.launch({channel:'chrome'});
async function check(page) {
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),{timeout:5000}).toBe(true).catch(async err=>{
    console.error('Overflow',await page.evaluate(()=>[location.pathname,innerWidth,document.documentElement.scrollWidth,
      ...[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1)
      .slice(0,8).map(el=>[el.tagName,el.getAttribute('class')?.slice(0,75),Math.round(el.getBoundingClientRect().right)])]));
    throw err;
  });
}
async function go(page,path) {
  const response=await page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:90000});
  assert.equal(response?.status(),200);
}
// Scroll normally and retain real hit testing for every control.
async function position(page,target) {
  await expect(target).toBeVisible();
  await target.evaluate(el=>el.scrollIntoView({behavior:'instant',block:'center'}));
}
async function submit(page,button,path) {
  await position(page,button);
  const [reply]=await Promise.all([
    page.waitForResponse(r=>r.url()===origin+path && r.request().method()==='POST',{timeout:60000}),
    button.click(),
  ]);
  const data=await reply.json();
  assert.equal(reply.ok(),true,'HTTP '+reply.status()+' '+(data.code||''));
  assert.equal(data.success,true);
  return data;
}
try {
  for(const width of [1365,390]) {
    const context=await browser.newContext({viewport:{width,height:width===390?844:768},serviceWorkers:'block'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage();
    page.on('pageerror', error => console.log('Browser error class',error.name));
    page.setDefaultTimeout(45000);
    const email='qa-'+randomUUID()+'@example.invalid';
    console.log('QA viewport',width,'checking undated favorites and market availability');
    const weeklyUrl=origin+'/api/menus/current';
    await page.route(weeklyUrl,r=>r.fulfill({json:{success:true,menu:null}}));
    await go(page,'/weekly-menu');
    await expect(page.getByRole('heading',{name:'Market favorites',exact:true})).toBeVisible();
    await expect(page.getByText(/Serenbe pickup is during market hours/).first()).toBeVisible();
    const favorite=page.getByRole('link',{name:'Ask about Gracious Roots',exact:true});
    await expect(favorite).toHaveAttribute('href','/contact?request=market-preorder&product=gracious-roots&market=serenbe&seenCents=1199#send-message');
    await check(page);
    await position(page,favorite);
    await favorite.click();
    await expect(page.locator('#send-message [name=message]')).toHaveValue(/Gracious Roots at Serenbe Farmers Market.*\$11\.99/);
    await page.unroute(weeklyUrl);
    console.log('QA viewport',width,'checking direct market links without posting a request');
    const marketPage=page.locator('#preorder-main');
    const question=marketPage.getByRole('link',{name:'Ask us about availability',exact:true});
    await go(page,'/preorder?product=gracious-roots&size=16oz&seenCents=1199');
    const chooseSerenbe=marketPage.getByRole('link',{name:'Ask about Serenbe pickup',exact:true});
    await expect(chooseSerenbe).toHaveAttribute('href','/contact?request=market-preorder&product=gracious-roots&market=serenbe&size=16oz&seenCents=1199#send-message');
    await position(page,chooseSerenbe);
    await chooseSerenbe.click();
    await expect(page.locator('#send-message [name=message]')).toHaveValue(/16 oz Gracious Roots at Serenbe Farmers Market.*\$11\.99/);
    await go(page,'/preorder?product=kissed-by-gods&market=serenbe&size=64oz&price=47.96');
    await expect(question).toHaveAttribute('href','/contact?request=market-preorder&product=kissed-by-gods&market=serenbe&size=64oz&seenCents=4796#send-message');
    await check(page);
    await position(page,question);
    await question.click();
    await expect(page.locator('#send-message [name=message]')).toHaveValue(/64 oz Kissed by Gods at Serenbe Farmers Market.*\$47\.96/);
    await go(page,'/preorder?product=kissed-by-gods&product=calm-waters&market=serenbe');
    await expect(marketPage).toContainText('incomplete or conflicting details');
    await expect(question).toHaveAttribute('href','/contact?request=market-preorder&market=serenbe#send-message');
    await page.evaluate(()=>sessionStorage.setItem('tog-preorder-cart-v1',JSON.stringify({'qa-old-item':1})));
    const catalogUrl=origin+'/api/storefront/catalog';
    const marketsUrl=origin+'/api/markets';
    const emptyLink=marketPage.getByRole('link',{name:'Ask us about market availability',exact:true});
    const marketQuestion='/contact?request=market-preorder&product=gracious-roots&market=serenbe#send-message';
    await page.route(catalogUrl,r=>r.fulfill({json:{success:true,products:[]}}));
    const observed=page.waitForResponse(r=>r.url()===marketsUrl && r.request().method()==='GET');
    await go(page,'/preorder?product=gracious-roots&marketId=serenbe');
    const feed=await observed;
    assert.equal(feed.status(),200);
    const serenbe=(await feed.json()).markets.find(m=>m.id==='serenbe' && m.isActive===true);
    assert.equal(serenbe.pickupStatus,'inquiry_only');
    assert.equal(serenbe.mapsUrl,'');
    assert.equal(serenbe.hours,'09:00-12:00');
    await expect(marketPage).toContainText('Pickup during market hours');
    await expect(marketPage.getByRole('heading',{name:'Serenbe Farmers Market',exact:true})).toBeVisible({timeout:45000});
    await expect(marketPage).toContainText('No products are available to reserve online right now.');
    await expect(emptyLink).toHaveAttribute('href',marketQuestion,{timeout:45000});
    await expect(marketPage).not.toContainText(/Next available pickup|reservation minimum|secure Square payment|Reserve your batch|10950 Hutcheson|Saturdays,/);
    await expect(marketPage.getByRole('button',{name:/Checkout|\$/i})).toHaveCount(0);
    await check(page);
    await page.route(marketsUrl,r=>r.fulfill({json:{success:true,markets:[]}}));
    await go(page,'/preorder?product=gracious-roots&market=serenbe');
    await expect(marketPage).toContainText('Market pickup details are unavailable',{timeout:45000});
    await expect(emptyLink).toHaveAttribute('href',marketQuestion,{timeout:45000});
    await check(page);
    await page.unroute(marketsUrl);
    await page.unroute(catalogUrl);
    await page.evaluate(()=>sessionStorage.removeItem('tog-preorder-cart-v1'));
    console.log('QA viewport',width,'checking unsupported sizes and fulfillment');
    await go(page,'/order-request?product=kissed-by-gods&size=16oz&variationId=VSZHBA37GKBBUNT5ESKGGBW2');
    await expect(page.getByText(/incomplete or conflicting details/)).toBeVisible();
    await expect(page.getByRole('button',{name:/Send my order details/})).toHaveCount(0);
    await go(page,'/order-request?product=kissed-by-gods');
    await expect(page.getByRole('link',{name:'View market options'}).first()).toHaveAttribute('href',/preorder.*product=kissed-by-gods/);
    await check(page);
    console.log('QA viewport',width,'testing delivery request and receipt');
    await go(page,'/order-request?product=herbal-vibe&fulfillment=delivery');
    const form=page.locator('form').filter({has:page.getByLabel('Quantity of Herbal Vibe')});
    await expect(form.getByLabel('Quantity of Herbal Vibe')).toHaveValue('1');
    await expect(form.locator('select')).toHaveValue('delivery');
    await expect(form).toContainText('Items subtotal: $15.99');
    await check(page);
    const send=form.getByRole('button',{name:/Send my order details/});
    await expect(send).toBeDisabled();
    // Wait for a genuine React state transition before entering contact details.
    // Next development mode can paint server-rendered inputs before hydration.
    const qty=form.getByLabel('Quantity of Herbal Vibe');
    await expect(async()=>{
      await qty.fill('1');
      await qty.fill('2');
      await expect(form).toContainText('Items subtotal: $31.98',{timeout:2000});
    }).toPass({timeout:30000});
    await qty.fill('1.5');
    await expect(form.getByRole('alert')).toContainText('whole quantities');
    const units=width===390?2:1;
    await qty.fill(String(units));
    await expect(form).toContainText('Items subtotal: $'+(15.99*units).toFixed(2));
    for(const [label,value] of [['Name','Browser Fixture'],['Email',email],['Street address','123 Example Street'],
      ['City','Atlanta'],['ZIP code','30315'],['Requested delivery window','12-15']]) {
      await form.getByLabel(label,{exact:true}).fill(value);
    }
    await expect(send).toBeDisabled();
    await position(page,form.getByRole('checkbox'));
    await form.getByRole('checkbox').check();
    await expect(form.getByRole('checkbox')).toBeChecked();
    await expect(send).toBeEnabled();
    await form.getByLabel('Email',{exact:true}).fill('not-an-email');
    await expect(send).toBeDisabled();
    await form.getByLabel('Email',{exact:true}).fill(email);
    await expect(send).toBeEnabled();
    let interrupted;
    if(width===390){
      await page.route(origin+'/api/order-requests',async route=>{
        const response=await route.fetch();
        assert.equal(response.status(),201);
        interrupted=await response.json();
        await route.abort('connectionreset');
      },{times:1});
      await position(page,send);
      await send.click();
      await expect(form.getByText('We couldn’t confirm the last request.')).toBeVisible();
      await expect(form.getByLabel('Email',{exact:true})).toHaveValue(email);
      const pending=await page.evaluate(()=>Object.entries(sessionStorage).filter(([k])=>k.startsWith('tog:pending:')));
      assert.equal(pending.length,1);
      assert.equal(JSON.stringify(pending).includes(email),false);
      await page.reload({waitUntil:'domcontentloaded'});
      await expect(qty).toHaveValue('2');
      await expect(form.getByLabel('Email',{exact:true})).toHaveValue('');
      await expect(form.getByRole('checkbox')).not.toBeChecked();
      for(const [label,value] of [['Name','Browser Fixture'],['Email',email],['Street address','123 Example Street'],
        ['City','Atlanta'],['ZIP code','30315'],['Requested delivery window','12-15']]){
        await form.getByLabel(label,{exact:true}).fill(value);
      }
      await position(page,form.getByRole('checkbox'));
      await form.getByRole('checkbox').check();
    }
    const posted=page.waitForRequest(r=>r.url()===origin+'/api/order-requests' && r.method()==='POST');
    const saved=await submit(page,send,'/api/order-requests');
    await page.getByRole('heading',{name:'We have your order details'}).waitFor();
    await expect(page.getByText(saved.requestId.slice(-12),{exact:true}).first()).toBeVisible();
    if(width===390){
      assert.equal(saved.requestId,interrupted.requestId);
      assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('tog:pending:'))),false);
      console.log('PASS interrupted response, private reload and same reference');
    }
    assert.equal(saved.paymentStatus,'not_charged');
    assert.equal(saved.merchandiseTotalCents,1599*units);
    const receiptButton=page.getByRole('button',{name:'Check status and quote'});
    await position(page,receiptButton);
    await receiptButton.click();
    await expect(page.getByText('Your request is under review. No charge or hold.')).toBeVisible();
    const mismatch=await page.request.post(origin+'/api/order-requests/message',{
      data:{requestId:saved.requestId,email:'different@example.invalid',action:'review'},
    });
    assert.equal(mismatch.status(),404);
    const body=(await posted).postDataJSON();
    const replay=await page.request.post(origin+'/api/order-requests',{data:body});
    assert.equal(replay.status(),200);
    assert.equal((await replay.json()).requestId,saved.requestId);
    body.items[0].quantity=3;
    const changed=await page.request.post(origin+'/api/order-requests',{data:body});
    assert.equal(changed.status(),409);
    assert.equal((await changed.json()).code,'IDEMPOTENCY_CONFLICT');
    const mongo=new MongoClient(env.MONGODB_URI);
    try {
      const rows=await mongo.db().collection('nonmarket_order_requests').find({'customer.email':email}).toArray();
      assert.equal(rows.length,1);
      assert.equal(rows[0]._id,saved.requestId);
      assert.equal(rows[0].paymentStatus,'not_charged');
      assert.equal(rows[0].squarePaymentId,null);
      assert.equal(rows[0].items[0].quantity,units);
      assert.equal(rows[0].merchandiseTotalCents,1599*units);
    } finally {await mongo.close()}
    assert.equal(saved.items[0].variationId,'AS4OJS33FJEHZMJ5W24IJ6TV');
    await expect(page.getByText(units===2?/2 × Herbal Vibe.*\$15\.99 each/:/1 × Herbal Vibe.*\$15\.99 each/)).toBeVisible();
    await expect(page.getByRole('link',{name:'Check the current menu for another request'})).toHaveAttribute('href','/weekly-menu');
    await check(page);
    console.log('QA viewport',width,'testing 64 oz inquiry at Serenbe');
    await go(page,'/order-request?product=kissed-by-gods&market=serenbe&size=64oz&price=47.96');
    const ask=page.getByRole('link',{name:'Ask us about availability'});
    await position(page,ask);
    await ask.click();
    await page.waitForURL(url=>url.origin===origin&&url.pathname==='/contact',{timeout:60000});
    const inquiry=page.locator('#send-message');
    await expect(inquiry.locator('[name=message]')).toHaveValue(/64 oz Kissed by Gods at Serenbe Farmers Market.*\$47\.96/,{timeout:45000});
    await expect(inquiry.locator('[name=message]')).toHaveValue(/pickup during market hours/);
    await inquiry.locator('[name=name]').fill('Browser Fixture');
    await inquiry.locator('[name=email]').fill(email);
    const ack=await submit(page,inquiry.getByRole('button',{name:'Send message'}),'/api/contact');
    await expect(inquiry.getByRole('status')).toContainText(ack.id.slice(-12),{timeout:30000});
    await check(page);
    // Simulate an unavailable receipt without ever dispatching this second message.
    await page.route(origin+'/api/contact',r=>r.fulfill({status:503,json:{success:false}}));
    await inquiry.locator('[name=name]').fill('Browser Fixture');
    await inquiry.locator('[name=email]').fill(email);
    await inquiry.locator('[name=subject]').fill('Unavailable receipt');
    await inquiry.locator('[name=message]').fill('Do not send');
    const retry=inquiry.getByRole('button',{name:'Send message'});
    await position(page,retry);
    await retry.click();
    await expect(inquiry.getByRole('button',{name:'Receipt unconfirmed'})).toBeDisabled();
    await expect(inquiry.getByText(/check with us by email/)).toBeVisible();
    console.log('Verified delivery, receipt, replay, conflict and independent readback',width,units);
    await go(page,'/explore/learn');
    const guide=page.getByRole('link',{name:/Sea moss in a drink/});
    await position(page,guide);
    await guide.click();
    await expect(page.getByRole('link',{name:'Explore Melon Rita'})).toHaveAttribute('href','/product/melon-rita');
    await check(page);
    await page.route(origin+'/api/quiz',r=>r.fulfill({status:503,json:{success:false}}));
    await go(page,'/quiz');
    const save=page.getByRole('button',{name:'Save my results'});
    const address=page.getByLabel('Email for saving results');
    const avoid=page.getByRole('button',{name:'ginger',exact:true});
    await expect(avoid).toBeEnabled();
    await position(page,avoid);
    await avoid.click();
    await expect(avoid).toHaveAttribute('aria-pressed','true');
    await address.fill(email);
    await expect(address).toHaveValue(email);
    await position(page,save);
    const [failure]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/quiz'),save.click()]);
    assert.equal(failure.status(),503);
    await expect(page.getByText(/could not confirm the save/)).toBeVisible();
    await expect(page.getByText(/Results saved/)).toHaveCount(0);
    await check(page);
    await go(page,'/subscriptions/gratitude-box');
    const waitlist=page.locator('form').filter({has:page.getByLabel('Email for availability')});
    await waitlist.getByLabel('Email for availability').fill(email);
    const consent=waitlist.getByRole('checkbox');
    await position(page,consent);
    await consent.check();
    const boxPath='/api/subscriptions/gratitude-box';
    const box=await submit(page,waitlist.getByRole('button',{name:'Join the waitlist'}),boxPath);
    assert.equal(box.status,'waitlist');
    assert.equal(box.billingStatus,'not_enrolled');
    assert.equal(box.payment,undefined);
    await expect(page.getByText(/Nothing has been reserved or charged/)).toBeVisible();
    await check(page);
    const optin={email,preference:'mixed',waitlistConsent:true};
    assert.equal((await page.request.post(origin+boxPath,{data:optin})).status(),200);
    assert.equal((await page.request.post(origin+boxPath,{data:{...optin,waitlistConsent:false}})).status(),400);
    const dbClient=new MongoClient(env.MONGODB_URI);
    try{
      const db=dbClient.db();
      const rows=await db.collection('subscription_intents').find({email}).toArray();
      assert.equal(rows.length,1);
      assert.equal(rows[0].billingStatus,'not_enrolled');
      assert.equal(rows[0].amountDue,0);
      assert.equal(rows[0].paymentLinkId,undefined);
      assert.equal(await db.collection('newsletter_subscribers').countDocuments({email}),0);
    } finally {await dbClient.close()}
    console.log('PASS box consent, deduplication and newsletter isolation',width);
    console.log('PASS storefront loopback',width,'request replay, two receipts, guide and quiz outage');
    await context.close();
  }
  const guest=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce'});
  await guest.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  for (const path of ['/api/admin/orders','/api/admin/customers','/api/admin/nonmarket-order-requests',
    '/api/admin/preorder-waitlist?list=box','/api/errors/list']){
    const denied=await guest.request.get(origin+path,{maxRedirects:0,timeout:60000});
    assert.equal(denied.status(),401,'Guest must be denied '+path);
  }
  console.log('PASS five guest access denials');
  const screen=await guest.newPage();
  for(const [width,height] of [[320,700],[390,844],[768,1024],[1365,768],[1680,1050]]){
    await screen.setViewportSize({width,height});
    await go(screen,'/weekly-menu');
    await expect(screen.getByRole('link',{name:/Ask about Gracious Roots/}).first()).toBeVisible();
    await expect(screen.locator('header button[aria-controls="mobile-menu"]')).toBeEnabled();
    await check(screen);
    if(width===768){
      const menu=screen.getByRole('button',{name:'Open menu',exact:true});
      await menu.click();
      await expect(screen.getByRole('navigation',{name:'Mobile navigation'})).toBeVisible();
      await check(screen);
      await screen.keyboard.press('Escape');
      await expect(menu).toBeFocused();
      await expect(screen.getByRole('navigation',{name:'Mobile navigation'})).toHaveCount(0);
      console.log('PASS tablet menu open, Escape and focus restoration');
    }
    await go(screen,'/order-request?product=herbal-vibe&fulfillment=delivery');
    await expect(screen.getByLabel('Quantity of Herbal Vibe')).toHaveValue('1');
    await check(screen);
    console.log('PASS weekly and delivery reflow with reduced motion',width);
  }
  await guest.close();
} finally {await browser.close();}
