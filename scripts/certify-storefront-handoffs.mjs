// Exercise only the existing job's disposable loopback server, without credentials.
// The production database and provider code are untouched.
import { chromium, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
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
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
}
async function go(page,path) {
  const response=await page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:90000});
  assert.equal(response?.status(),200);
}
async function submit(page,button,path) {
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
    const context=await browser.newContext({viewport:{width,height:width===390?844:900},serviceWorkers:'block'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage();
    page.on('pageerror', error => console.log('Browser error class',error.name));
    page.setDefaultTimeout(45000);
    const email='qa-'+randomUUID()+'@example.invalid';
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
    await qty.fill('1');
    await expect(form).toContainText('Items subtotal: $15.99');
    for(const [label,value] of [['Name','Browser Fixture'],['Email',email],['Street address','123 Example Street'],
      ['City','Atlanta'],['ZIP code','30315'],['Requested delivery window','12-15']]) {
      await form.getByLabel(label,{exact:true}).fill(value);
    }
    await expect(send).toBeDisabled();
    await form.getByRole('checkbox').check();
    await expect(form.getByRole('checkbox')).toBeChecked();
    await expect(send).toBeEnabled();
    const saved=await submit(page,send,'/api/order-requests');
    await page.getByRole('heading',{name:'We have your order details'}).waitFor();
    await expect(page.getByText(saved.requestId.slice(-12),{exact:true}).first()).toBeVisible();
    assert.equal(saved.paymentStatus,'not_charged');
    assert.equal(saved.merchandiseTotalCents,1599);
    assert.equal(saved.items[0].variationId,'AS4OJS33FJEHZMJ5W24IJ6TV');
    await expect(page.getByText(/1 × Herbal Vibe.*\$15\.99 each/)).toBeVisible();
    await expect(page.getByRole('link',{name:'Check the current menu for another request'})).toHaveAttribute('href','/weekly-menu');
    await check(page);
    console.log('QA viewport',width,'testing 64 oz inquiry at Serenbe');
    await go(page,'/order-request?product=kissed-by-gods&market=serenbe&size=64oz&price=47.96');
    await page.getByRole('link',{name:'Ask us about availability'}).click();
    const inquiry=page.locator('#send-message');
    await expect(inquiry.locator('[name=message]')).toHaveValue(/64 oz Kissed by Gods at Serenbe Farmers Market.*\$47\.96/);
    await inquiry.locator('[name=name]').fill('Browser Fixture');
    await inquiry.locator('[name=email]').fill(email);
    const ack=await submit(page,inquiry.getByRole('button',{name:'Send message'}),'/api/contact');
    await expect(inquiry.getByRole('status')).toContainText(ack.id.slice(-12));
    await check(page);
    console.log('PASS storefront loopback',width,'delivery $15.99, return link, conflicting size, 64 oz Serenbe $47.96, two receipts');
    await context.close();
  }
} finally {await browser.close();}
