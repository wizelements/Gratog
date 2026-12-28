// Exercise the rendered forms only on the sandbox job's loopback server.
// A separate connection reads the saved records. No Square call, card, or notification.
import { chromium, expect as playwrightExpect } from '@playwright/test';
const expect = playwrightExpect.configure({timeout:45000});
import { createClient } from '@libsql/client';
import { readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { ensureRequests } from '../lib/commerce/turso-requests.mjs';
import { saveWeeklyMenu, changeWeeklyPublication } from '../lib/menus/turso-maintenance.mjs';

const origin='http://127.0.0.1:3333';
const env=process.env;
const localPath=env.TOG_DISPOSABLE_REQUEST_DB;
const forbidden=['VERCEL','VERCEL_ENV','TURSO_DATABASE_URL','TURSO_AUTH_TOKEN','TURSO_STAGING_AUTH_TOKEN',
  'TURSO_STAGING_DATABASE_URL','RESEND_API_KEY','SQUARE_ACCESS_TOKEN','SQUARE_PRODUCTION_ACCESS_TOKEN'];
if(env.BASE_URL!==origin || env.NODE_ENV!=='development' || env.SQUARE_ENVIRONMENT!=='sandbox' ||
   !env.GITHUB_ACTIONS ||
   !localPath || forbidden.some(key=>env[key]) || !(await realpath(localPath)).startsWith(await realpath(tmpdir())+sep) ||
   !localPath.endsWith('/requests.db') || (await realpath(localPath))!==localPath || /[?#]/.test(localPath)) {
  throw Error('Refusing browser QA outside the disposable loopback job');
}
const db=createClient({url:'file:'+localPath});
const browser=await chromium.launch(env.TOG_QA_CHROMIUM ? {executablePath:env.TOG_QA_CHROMIUM} : {channel:'chrome'});
const products=[{id:'kissed-by-gods',slug:'kissed-by-gods',name:'Kissed by Gods'}];
const zoned=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
const parts=Object.fromEntries(zoned.formatToParts(new Date()).map(p=>[p.type,p.value]));
const today=new Date(parts.year+'-'+parts.month+'-'+parts.day+'T12:00:00Z');
const monday=n=>new Date(today.getTime()+(n-(today.getUTCDay()+6)%7)*86400000).toISOString().slice(0,10);
async function check(page) {
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
}
async function go(page,path) {
  const response=await page.goto(origin+path,{waitUntil:'load',timeout:90000});
  assert.equal(response?.status(),200);
}
// Next development mode alone forces PWADiagnostics over the lower half of a phone.
// Move only that read-only debug panel into normal flow. Keep real navigation,
// cookie prompts, submission controls and all Playwright actionability checks.
async function position(page,target) {
  const panel=page.getByRole('heading',{name:'PWA Status',exact:true});
  // The panel mounts after hydration. A count taken at load can miss it.
  await panel.evaluate(el=>{
    const debug=el.parentElement;
    if(debug?.classList.contains('z-[9999]') && !debug.querySelector('button,input,a'))
      debug.style.position='static';
  });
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
  await db.execute('CREATE TABLE markets (id TEXT PRIMARY KEY, name TEXT, slug TEXT, active INTEGER)');
  await db.executeMultiple(await readFile(new URL('../db/migrations/0031_weekly_menu_model.sql',import.meta.url),'utf8'));
  await ensureRequests(db);
  const draft=await saveWeeklyMenu(db,{title:'Disposable test week',imageUrl:'https://example.invalid/menu.png',
    linkedProducts:['kissed-by-gods'],weekStart:monday(0),weekEnd:monday(6)},products,'disposable-operator');
  let menu=draft;
  for(const width of [1365,390]) {
    const context=await browser.newContext({viewport:{width,height:width===390?844:900},serviceWorkers:'block'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage();
    const browserErrors=[];
    page.on('pageerror',error=>{
      // A visible receipt is insufficient if the page threw while loading.
      const detail=[error.name,error.message.slice(0,120),new URL(page.url()).pathname,
        error.stack?.split('\n')[1]?.trim().slice(0,150)];
      console.log('Uncaught browser error',JSON.stringify(detail));
      browserErrors.push(detail);
    });
    page.setDefaultTimeout(45000);
    const email='qa-'+randomUUID()+'@example.invalid';
    console.log('QA viewport',width,'testing home and request entry');
    await go(page,'/');
    const main = page.getByRole('main');
    await expect(main.getByRole('heading',{level:1})).toHaveText(/A fresh taste\s*of Atlanta/);
    await expect(main.getByRole('link',{name:'Explore the menu'})).toHaveAttribute('href','/catalog');
    await check(page);
    const receipt = main.getByRole('link',{name:'Check a request'});
    await position(page,receipt);
    await receipt.click();
    await page.waitForURL('**/order-request#receipt');
    await expect(page.getByLabel('Private receipt code')).toBeVisible();
    await go(page,'/');
    const delivery = main.getByRole('link',{name:'Request delivery',exact:true});
    await position(page,delivery);
    await delivery.click();
    await page.waitForURL('**/order-request?fulfillment=delivery');
    await expect(page.getByLabel('Requested service')).toHaveValue('delivery');
    await check(page);
    console.log('QA viewport',width,'checking undated favorites and market availability');
    await go(page,'/markets');
    const guidance=page.locator('[data-market-status="inquiry-only"]');
    await expect(guidance).toContainText('every Saturday, 9:00 AM – 12:00 PM Eastern');
    await expect(guidance).toContainText('unless the market or our team has a scheduling conflict');
    await expect(guidance).not.toContainText(/Next:|10950 Hutcheson/);
    console.log('QA viewport',width,'testing inquiry catalog and details');
    await go(page,'/catalog?search=herbal');
    const herb=page.getByTestId('enhanced-product-card-herbal-vibe');
    await expect(herb).toContainText('$15.99');
    await expect(herb.getByRole('link',{name:/Request this item/})).toHaveAttribute('href','/order-request?product=herbal-vibe');
    await expect(herb.getByRole('button',{name:/add to cart/i})).toHaveCount(0);
    await check(page);
    const search=page.getByRole('searchbox',{name:'Search products'});
    await expect(search).toHaveValue('herbal');
    await expect.poll(()=>herb.evaluate(node=>node.getBoundingClientRect().top)).toBeLessThan(width===390?1688:900);
    await expect.poll(()=>search.evaluate(node=>node.getBoundingClientRect().top)).toBeLessThan(844);
    // Wait for the browser to hydrate the rendered cards and bind network events
    // before cutting its connection to the JavaScript bundles.
    await expect(search).toHaveAttribute('data-connected','true');
    await context.setOffline(true);
    try{
      await expect.poll(()=>page.evaluate(()=>navigator.onLine)).toBe(false);
      await expect(search).toHaveAttribute('data-connected','false');
      await expect(page.getByText(/Search the items already loaded/)).toBeVisible();
      await search.fill('mint');
      await expect(page.getByTestId('enhanced-product-card-supplemint')).toBeVisible();
      await page.waitForURL(url=>url.searchParams.get('search')==='mint');
      await search.fill('');
      await page.waitForURL(url=>!url.searchParams.has('search'));
    }finally{await context.setOffline(false);}
    await expect(search).toHaveAttribute('data-connected','true');
    await expect(page.getByText(/Search the items already loaded/)).toHaveCount(0);
    console.log('PASS offline catalog search and reconnect',width);
    await go(page,'/catalog?category=gels');
    const gel=page.getByTestId('enhanced-product-card-soursop-chai-gel');
    await expect(gel).toContainText('Ask for price');
    await expect(gel).not.toContainText('$36');
    await expect(search).toHaveAttribute('data-connected','true');
    const detail=gel.locator('a[href="/product/soursop-chai-gel"]').first();
    await position(page,detail);
    await detail.click();
    await page.waitForURL(url=>url.pathname==='/product/soursop-chai-gel');
    await page.goBack({waitUntil:'domcontentloaded'});
    await page.waitForURL(url=>url.searchParams.get('category')==='gels');
    await expect(gel).toContainText('Ask for price');
    await expect(gel).not.toContainText('$36');
    await expect(herb).toHaveCount(0);
    console.log('PASS gel detail and Back retained category',width);
    await go(page,'/product/herbal-vibe');
    await expect(page.getByRole('heading',{level:1})).toContainText('Herbal Vibe');
    await expect(page.getByRole('link',{name:'Request this item — no charge'}).first()).toHaveAttribute('href','/order-request?product=herbal-vibe');
    await check(page);
    console.log('PASS inquiry search, gel filter and Herbal Vibe detail',width);
    console.log('QA viewport',width,'testing empty and explicitly published weeks');
    await go(page,'/weekly-menu');
    await page.getByRole('heading',{name:'The weekly menu is being confirmed'}).waitFor();
    await expect(page.getByRole("link",{name:"Ask about Gracious Roots",exact:true})).toHaveAttribute("href","/contact?request=market-preorder&product=gracious-roots&market=serenbe&seenCents=1199#send-message");
    await expect(page.getByRole('link',{name:'Ask about market availability'})).toHaveAttribute('href','/contact?request=market-preorder&market=serenbe#send-message');
    await check(page);
    menu=await changeWeeklyPublication(db,menu.id,menu.updatedAt,'publish',products,'disposable-operator');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.getByRole('heading',{name:'Kissed by Gods',exact:true}).first().waitFor();
    await expect(page.getByRole('link',{name:'Ask about Kissed by Gods',exact:true})).toHaveAttribute('href','/contact?request=market-preorder&product=kissed-by-gods&market=serenbe#send-message');
    await check(page);
    menu=await changeWeeklyPublication(db,menu.id,menu.updatedAt,'unpublish',products,'disposable-operator');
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
    assert.match(serenbe.pickupPolicy,/every Saturday.*scheduling conflict/);
    for (const key of ['address','addressLine','mapsUrl','parkingNotes']) assert.equal(serenbe[key],'');
    await expect(marketPage).toContainText(serenbe.pickupPolicy);
    await expect(marketPage.getByRole('heading',{name:'Serenbe Farmers Market',exact:true})).toBeVisible({timeout:45000});
    await expect(marketPage).toContainText('No products are available to reserve online right now.');
    await expect(emptyLink).toHaveAttribute('href',marketQuestion,{timeout:45000});
    await expect(marketPage).not.toContainText(/Next available pickup|reservation minimum|secure Square payment|Reserve your batch|10950 Hutcheson|Saturdays,/);
    await expect(marketPage.getByRole('button',{name:/Checkout|\$/i})).toHaveCount(0);
    await check(page);
    // A stocked fixture plus a saved basket cannot override an inquiry-only visit.
    await page.unroute(catalogUrl);
    const stocked={id:'gracious-roots',slug:'gracious-roots',name:'Gracious Roots',
      priceCents:1199,checkoutReady:true,inventoryVerified:true,inStock:true,stock:20,
      variations:[{id:'fixture-16',name:'16 oz',priceCents:1199,inventoryVerified:true,stock:20}]};
    await page.route(catalogUrl,r=>r.fulfill({json:{success:true,products:[stocked]}}));
    await page.evaluate(()=>sessionStorage.setItem('tog-preorder-cart-v1',JSON.stringify({'gracious-roots':6})));
    await go(page,'/preorder?product=gracious-roots&marketId=serenbe');
    await expect(emptyLink).toHaveAttribute('href',marketQuestion);
    await expect(marketPage).not.toContainText(/Checkout|Reserve your batch|Next available pickup|\$71\.94/i);
    assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('tog-preorder-cart-v1'))['gracious-roots']),6);
    await page.route(marketsUrl,r=>r.fulfill({json:{success:true,markets:[]}}));
    await go(page,'/preorder?product=gracious-roots&market=serenbe');
    await expect(marketPage).toContainText('Market pickup details are unavailable',{timeout:45000});
    await expect(emptyLink).toHaveAttribute('href',marketQuestion,{timeout:45000});
    await check(page);
    await page.unroute(marketsUrl);
    await page.unroute(catalogUrl);
    await page.evaluate(()=>sessionStorage.removeItem('tog-preorder-cart-v1'));
    console.log('QA viewport',width,'checking unsupported sizes and fulfillment');
    await go(page,'/preorder-request?product=herbal-vibe&marketLocationId=serenbe&variantLabel=64oz');
    const legacyInquiry=page.getByRole('link',{name:'Ask us about availability',exact:true});
    await expect(legacyInquiry).toHaveAttribute('href','/contact?request=market-preorder&product=herbal-vibe&market=serenbe&size=64oz#send-message');
    await expect(page.getByRole('button',{name:/Send my order details/})).toHaveCount(0);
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
    await expect(form).toContainText('unless the market or our team has a scheduling conflict');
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
    await qty.fill('1');
    await expect(form).toContainText('Items subtotal: $15.99');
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
    const zip=form.getByLabel('ZIP code',{exact:true});
    await zip.fill('10001');
    await expect(send).toBeDisabled();
    await expect(form.locator('#destination-error')).toContainText('Georgia');
    await zip.fill('30315');
    await expect(send).toBeEnabled();

    await qty.fill('1.5');
    await expect(send).toBeDisabled();
    await expect(form.getByText(/Enter whole quantities/)).toBeVisible();
    await qty.fill('1');
    await form.locator('select').selectOption('pickup');
    await form.locator('input[type=date]').fill('2020-01-07');
    await expect(form.getByText(/Choose an upcoming Monday/)).toBeVisible();
    await expect(send).toBeDisabled();
    await form.locator('select').selectOption('delivery');
    await expect(send).toBeEnabled();
    if(width===1365){
      // Exercise the real error response from a blocked insert on disposable SQLite.
      // Other fixtures share this database. Check both the baseline and this buyer.
      const countOrders=async()=>Number((await db.execute('SELECT count(*) n FROM tog_order_requests')).rows[0].n);
      const baseline=await countOrders();
      await db.execute("CREATE TRIGGER fail_request BEFORE INSERT ON tog_order_requests BEGIN SELECT RAISE(ABORT,'simulated write outage'); END");
      try{
        await position(page,send);
        const [failed]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/order-requests'&&r.request().method()==='POST'),send.click()]);
        assert.equal(failed.status(),503);
        await expect(form.getByText(/couldn’t confirm the last request/)).toBeVisible();
        await expect(form.getByLabel('Email',{exact:true})).toHaveValue(email);
        await expect(form.getByLabel('Street address',{exact:true})).toHaveValue('123 Example Street');
        await expect(qty).toHaveValue('1');
        assert.equal(await countOrders(),baseline);
        const attempts=await db.execute({sql:"SELECT count(*) AS n FROM tog_order_requests WHERE json_extract(payload,'$.customer.email')=?",args:[email]});
        assert.equal(Number(attempts.rows[0].n),0);
        console.log('PASS failed insert returned 503, retained the draft and stored no order');
      }finally{await db.execute('DROP TRIGGER fail_request');}
    }
    // Lose a committed response at phone width and retry after a reload.
    let original;
    if(width===390){
      const endpoint=origin+'/api/order-requests';
      let posts=0;
      await page.route(endpoint,async route=>{
        posts++;
        const committed=await route.fetch({maxRedirects:0});
        original=await committed.json();
        original.httpStatus=committed.status();
        await route.abort('connectionreset');
      });
      await position(page,send);
      await send.evaluate(button=>{button.click();button.click()});
      await expect(form.getByText(/couldn’t confirm the last request/)).toBeVisible();
      assert.equal(posts,1);
      assert.equal(original.httpStatus,201);
      assert.equal(original.emailStatus,'unavailable');
      await page.unroute(endpoint);
      await page.reload({waitUntil:'domcontentloaded'});
      await expect(form.getByText(/couldn’t confirm the last request/)).toBeVisible();
      await expect(qty).toHaveValue('1');
      await expect(form.locator('select')).toHaveValue('delivery');
      await expect(form.getByRole('checkbox')).not.toBeChecked();
      for(const [label,value] of [['Name','Browser Fixture'],['Email',email],['Street address','123 Example Street'],
        ['City','Atlanta'],['ZIP code','30315'],['Requested delivery window','12-15']]){
        const input=form.getByLabel(label,{exact:true});
        await expect(input).toHaveValue('');
        await input.fill(value);
      }
      await position(page,form.getByRole('checkbox'));
      await form.getByRole('checkbox').check();
      await expect(send).toBeEnabled();
    }
    const saved=await submit(page,send,'/api/order-requests');
    if(original){
      assert.equal(saved.requestId,original.requestId);
      const unique=await db.execute({sql:"SELECT count(*) AS n FROM tog_order_requests WHERE json_extract(payload,'$.customer.email')=?",args:[email]});
      assert.equal(unique.rows[0].n,1);
      console.log('PASS duplicate submit, committed response lost, reload and retry returned one uncharged receipt');
    }
    await page.getByRole('heading',{name:'We have your order details'}).waitFor();
    await expect(page.getByText(saved.requestId.slice(-12),{exact:true}).first()).toBeVisible();
    assert.equal(saved.paymentStatus,'not_charged');
    assert.equal(saved.merchandiseTotalCents,1599);
    assert.equal(saved.items[0].variationId,'AS4OJS33FJEHZMJ5W24IJ6TV');
    await expect(page.getByText(/1 × Herbal Vibe.*\$15\.99 each/)).toBeVisible();
    await expect(page.getByRole('link',{name:'Check the current menu for another request'})).toHaveAttribute('href','/weekly-menu');
    const result=await db.execute({sql:'SELECT payload FROM tog_order_requests WHERE id=?',args:[saved.requestId]});
    assert.equal(result.rows.length,1);
    const row=JSON.parse(result.rows[0].payload);
    assert.equal(row.fulfillmentType,'delivery');
    assert.equal(row.customer.email,email);
    assert.equal(row.items[0].variationId,'AS4OJS33FJEHZMJ5W24IJ6TV');
    assert.equal(row.items[0].unitPriceCents,1599);
    assert.equal(row.capacityReserved,false);
    assert.equal(row.paymentStatus,'not_charged');
    assert.equal(row.squarePaymentId,null);
    assert.equal(row.squareOrderId,null);
    await check(page);
    const back=page.getByRole('link',{name:'Check the current menu for another request'});
    await position(page,back);
    await back.click();
    await page.getByRole('heading',{name:'The weekly menu is being confirmed'}).waitFor();
    await go(page,'/order-request');
    await page.locator('summary').filter({hasText:'Check your quote'}).click();
    await page.getByLabel('Private receipt code',{exact:true}).fill(saved.requestId.slice(-64));
    await page.getByLabel('Request email',{exact:true}).fill(email);
    const checkStatus=page.getByRole('button',{name:'Check status and quote'});
    await position(page,checkStatus);
    await checkStatus.click();
    await expect(page.getByText(/Your request is under review/)).toBeVisible();
    assert(!page.url().includes(saved.requestId.slice(-64)));
    assert(!page.url().includes(email));
    await page.getByLabel('Your message',{exact:true}).fill('Please confirm the delivery time.');
    const reply=await submit(page,page.getByRole('button',{name:'Send my note'}),'/api/order-requests/message');
    await expect(page.getByText(/Your note is in our inbox/)).toBeVisible();
    const after=JSON.parse((await db.execute({sql:'SELECT payload FROM tog_order_requests WHERE id=?',args:[saved.requestId]})).rows[0].payload);
    assert.equal(after.customerMessages.length,1);
    assert.equal(after.customerMessages[0].messageId,reply.messageId);
    assert.equal(after.status,'awaiting_merchant_review');
    assert.equal(after.finalQuote,null);
    console.log('PASS reopened receipt and verified note on original request',width);
    console.log('QA viewport',width,'testing 64 oz inquiry at Serenbe');
    await go(page,'/order-request?product=kissed-by-gods&market=serenbe&size=64oz&price=47.96');
    const ask=page.getByRole('link',{name:'Ask us about availability'});
    await position(page,ask);
    await ask.click();
    await page.waitForURL(url=>url.origin===origin&&url.pathname==='/contact',{timeout:60000});
    const inquiry=page.locator('#send-message');
    await expect(inquiry.locator('[name=message]')).toHaveValue(/64 oz Kissed by Gods at Serenbe Farmers Market.*\$47\.96/,{timeout:45000});
    await inquiry.locator('[name=name]').fill('Browser Fixture');
    await inquiry.locator('[name=email]').fill(email);
    const ack=await submit(page,inquiry.getByRole('button',{name:'Send message'}),'/api/contact');
    await expect(inquiry.getByRole('status')).toContainText(ack.id.slice(-12),{timeout:30000});
    const contact=await db.execute({sql:'SELECT message,notification_status,notification_id FROM tog_contact_messages WHERE id=?',args:[ack.id]});
    assert.equal(contact.rows.length,1);
    assert.match(contact.rows[0].message,/64 oz Kissed by Gods at Serenbe Farmers Market.*\$47\.96/);
    assert.equal(contact.rows[0].notification_id,null);
    assert.equal(contact.rows[0].notification_status,'unavailable');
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
    console.log('PASS browser loopback',width,'dated menu; Herbal Vibe delivery $15.99; return; 64 oz Serenbe $47.96; both database receipts');
    await context.close();
    assert.deepEqual(browserErrors,[],'Uncaught exception in storefront journey');
    console.log('PASS no uncaught browser exceptions',width);
  }
} finally {await browser.close();db.close();}
