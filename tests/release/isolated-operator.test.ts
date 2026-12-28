import { expect, it, vi, beforeAll, afterAll, afterEach, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import bcrypt from 'bcryptjs';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

// Only the two network constructors are replaced with a shared disposable db.
// Exercise real bcrypt, JWT, Edge session checks, Node routes and persistence.
const state = vi.hoisted(() => ({ db: null as any, node: vi.fn(), edge: vi.fn() }));
vi.mock('@libsql/client', () => ({ createClient: state.node }));
vi.mock('@libsql/client/web', () => ({ createClient: state.edge }));
vi.mock('@/lib/auth/unified-admin', () => ({})); // Unused legacy re-exports
import { middleware } from '@/middleware';
import { certificationUrl, previewBinding } from '@/lib/commerce/preview-binding.mjs';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { getTursoAdminClient } from '@/lib/auth/turso-admin-store.mjs';
import { sendTursoAdminResetEmail } from '@/lib/auth/turso-admin-mailer.mjs';
import { POST as login } from '@/app/api/admin/auth/login/route';
import { POST as guest } from '@/app/api/order-requests/message/route';
import { GET as me } from '@/app/api/admin/auth/me/route';
import { GET as csrf } from '@/app/api/admin/auth/csrf/route';
import { POST as logout } from '@/app/api/admin/auth/logout/route';
import { POST as reset } from '@/app/api/admin/auth/reset-password/route';
import { GET as inbox } from '@/app/api/admin/contact-messages/route';
import { GET as list, PATCH as status } from '@/app/api/admin/nonmarket-order-requests/route';
import { ensureContactInbox, saveContactMessage } from '@/lib/contact/turso-inbox.mjs';
import { ensureRequests, saveRequest } from '@/lib/commerce/turso-requests.mjs';

import { POST as saveMenu, GET as menus } from '@/app/api/admin/menus/route';
import { GET as current } from '@/app/api/menus/current/route';

const account = { email: 'test-operator@example.invalid', password: randomUUID() };
const env = { VERCEL_ENV:'preview', DATABASE_PROVIDER:'turso', SQUARE_ENVIRONMENT:'sandbox',
  TURSO_STAGING_DATABASE_URL:certificationUrl, TURSO_STAGING_AUTH_TOKEN:randomUUID(),
  JWT_SECRET:randomUUID(), SQUARE_MOCK_MODE:'false' };
const id = 'nonmarket_order_request_' + '3'.repeat(64);
const noNetwork = vi.fn(() => { throw Error('Network disabled'); });
function request(path: string, cookie = '', data?: unknown, token?: string, method = 'POST') {
  return new NextRequest('https://example.invalid/api/admin/'+path, { method: data ? method : 'GET',
    headers:{cookie,'content-type':'application/json',...(token ? {'x-csrf-token':token} : {})},
    ...(data ? {body:JSON.stringify(data)} : {}) });
}

let directory:string;
beforeAll(async () => {
  const real = await vi.importActual<typeof import('@libsql/client')>('@libsql/client');
  directory = await mkdtemp(join(tmpdir(),'tog-operator-'));
  const db = state.db = real.createClient({url:'file:'+join(directory,'operator.db').replaceAll('\\','/')});
  state.node.mockImplementation(() => db);
  state.edge.mockImplementation(() => db);
  await db.execute('CREATE TABLE tog_admin_users (id TEXT PRIMARY KEY, email TEXT, name TEXT, role TEXT, password_hash TEXT, is_active INTEGER, session_version INTEGER, must_change_password INTEGER, last_login_at INTEGER)');
  await db.execute('CREATE TABLE tog_admin_audit (id TEXT PRIMARY KEY, admin_id TEXT, action TEXT, occurred_at INTEGER, metadata_json TEXT)');
  await db.execute({sql:'INSERT INTO tog_admin_users VALUES (?,?,?,?,?,1,1,0,NULL)',args:['qa',account.email,'Test operator','admin',await bcrypt.hash(account.password,6)]});
  await ensureContactInbox(db);
  await ensureRequests(db);
  await saveContactMessage(db,{id:randomUUID(),name:'Test',email:'guest@example.invalid',subject:'Inquiry',message:'64 oz at Serenbe',createdAt:Date.now()});
  await saveRequest(db,{_id:id, requestHash:'fixture', customer:{email:'guest@example.invalid'}, createdAt:new Date(), merchandiseTotalCents:1599,
    status:'awaiting_merchant_review',capacityReserved:false,paymentStatus:'not_charged'});
});
afterAll(async () => {
  state.db?.close();
  if (directory) await rm(directory,{recursive:true,force:true,maxRetries:5});
});
beforeEach(() => {
  for (const key of ['TURSO_DATABASE_URL','TURSO_AUTH_TOKEN','TOG_DISPOSABLE_REQUEST_DB','MONGODB_URI','MONGO_URL']) vi.stubEnv(key,undefined);
  for (const [key,val] of Object.entries(env)) vi.stubEnv(key,val);
  vi.stubGlobal('fetch', noNetwork);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); expect(noNetwork).not.toHaveBeenCalled(); });

it('keeps the pre-provisioned preview contact inbox free of schema writes',async()=>{
  vi.stubEnv('GRATOG_SCHEMA_READY','1');
  const execute=vi.fn();
  await ensureContactInbox({execute});
  expect(execute).not.toHaveBeenCalled();
  vi.stubEnv('GRATOG_SCHEMA_READY','0');
  await ensureContactInbox({execute});
  expect(execute).toHaveBeenCalledOnce();
});

it('rejects mixed bindings and lookalike hosts before opening a client', async () => {
  for (const extra of [{TURSO_DATABASE_URL:'libsql://example.invalid'},{TURSO_AUTH_TOKEN:'fixture'},
    {TURSO_STAGING_DATABASE_URL:certificationUrl+'.example.invalid'},{TURSO_STAGING_DATABASE_URL:'libsql://staging.invalid'},
    {SQUARE_ENVIRONMENT:'production'},{TURSO_STAGING_AUTH_TOKEN:''},{SQUARE_MOCK_MODE:'true'},{MONGODB_URI:'fixture'}]) {
    expect(()=>previewBinding({...env,...extra})).toThrow('ISOLATED_TURSO_REQUIRED');
  }
  expect(()=>getTursoAdminClient()).toThrow('PREVIEW_REQUIRES_ISOLATION');
  vi.stubEnv('TURSO_AUTH_TOKEN','fixture');
  expect((await login(request('auth/login','',account))).status).toBe(503);
  vi.stubEnv('TURSO_AUTH_TOKEN',undefined);
  vi.stubEnv('JWT_SECRET','');
  expect((await login(request('auth/login','',account))).status).toBe(503);
  expect(state.node).not.toHaveBeenCalled();
  expect(state.edge).not.toHaveBeenCalled();
});
it('rejects reset initiation and completion on a preview, even with a mail key',async () => {
  vi.stubEnv('RESEND_API_KEY','fixture');
  for (const body of [{email:account.email},{token:'1'.repeat(64),newPassword:randomUUID()}]) {
    expect((await reset(request('auth/reset-password','',body))).status).toBe(503);
  }
  await expect(sendTursoAdminResetEmail({email:account.email,token:'fixture',expiresMinutes:30})).rejects.toThrow('PREVIEW_RECOVERY_DISABLED');
});
it('checks the current session, reads both inboxes, rejects missing CSRF and respects revocation', async () => {
  expect((await middleware(request('contact-messages'))).status).toBe(401);
  const signed=await login(request('auth/login','',account));
  expect(signed.status).toBe(200);
  const cookie='admin_token='+signed.cookies.get('admin_token')?.value;
  const session=request('auth/me',cookie);
  vi.stubEnv('TURSO_DATABASE_URL','libsql://unused.invalid');
  expect((await middleware(session)).status).toBe(401);
  vi.stubEnv('TURSO_DATABASE_URL',undefined);
  expect((await middleware(session)).headers.get('x-middleware-next')).toBe('1');
  expect((await me(session)).status).toBe(200);
  expect((await middleware(request('unrelated',cookie))).status).toBe(401);
  expect(state.node.mock.calls[0][0].url).toBe(certificationUrl);
  expect(state.edge.mock.calls[0][0].url).toBe(certificationUrl);
  const key=(await csrf(request('auth/csrf',cookie))).cookies.get('admin_csrf')?.value;
  expect(key).toMatch(/^[0-9a-f]{64}$/);
  const both=cookie+'; admin_csrf='+key;
  const orders='nonmarket-order-requests';
  expect((await (await inbox(request('contact-messages',both))).json()).messages[0].message).toBe('64 oz at Serenbe');
  expect((await (await list(request(orders,both))).json()).requests[0].merchandiseTotalCents).toBe(1599);
  const data={requestId:id,action:'claim',version:0,note:'First review'};
  expect((await status(request(orders,both,data,undefined,'PATCH'))).status).toBe(403);
  expect((await status(request(orders,both,data,key,'PATCH'))).status).toBe(200);
  expect((await state.db.execute('SELECT count(*) n FROM tog_admin_users')).rows[0].n).toBe(1);
  expect((await status(request(orders,both,data,key,'PATCH'))).status).toBe(409);
  const second={email:'second@example.invalid',password:randomUUID()};
  await state.db.execute({sql:'INSERT INTO tog_admin_users VALUES (?,?,?,?,?,1,1,0,NULL)',args:['second',second.email,'Second operator','admin',await bcrypt.hash(second.password,6)]});
  const signed2=await login(request('auth/login','',second));
  expect(signed2.status).toBe(200);
  const key2=signed2.cookies.get('admin_csrf')!.value;
  const both2='admin_token='+signed2.cookies.get('admin_token')!.value+'; admin_csrf='+key2;
  expect((await status(request(orders,both2,data,key2,'PATCH'))).status).toBe(409);
  const review=(action:string,version:number)=>status(request(orders,both,{
    ...data,action,version,...(action==='quote'?{quote:{taxCents:100,feeCents:200}}:{})
  },key,'PATCH'));
  const buyer=(payload:Record<string,unknown>)=>guest(new NextRequest('https://example.invalid/api/order-requests/message',{
    method:'POST',headers:{'content-type':'application/json','x-real-ip':'198.51.100.51'},
    body:JSON.stringify({requestId:id,email:'guest@example.invalid',...payload})
  }));
  expect((await review('correction',1)).status).toBe(200);
  const reply={message:'Please confirm my pickup time.',messageId:randomUUID()};
  expect((await buyer(reply)).status).toBe(201);
  expect(await (await buyer(reply)).json()).toMatchObject({duplicate:true,squareSmsSent:false});
  expect((await buyer({...reply,message:'Changed note'})).status).toBe(409);
  expect((await review('availability',2)).status).toBe(409);
  expect((await review('availability',3)).status).toBe(200);
  expect((await review('quote',4)).status).toBe(200);
  const verified=(await (await list(request(orders,both2))).json()).requests[0];
  expect(verified.finalQuote.totalCents).toBe(1899);
  expect(verified.reviewHistory.length).toBe(4);
  expect(verified.customerMessages).toHaveLength(1);
  expect(verified.reviewHistory.every((r:any)=>r.notificationSent===false)).toBe(true);
  expect((await buyer({action:'review',email:'other@example.invalid'})).status).toBe(404);
  const receipt=await (await buyer({action:'review'})).json();
  expect(receipt).toMatchObject({status:'quoted',quote:{totalCents:1899},updatedAt:verified.lastMerchantActionAt});
  expect(receipt).not.toHaveProperty('reviewHistory');
  const queue=(view:string,session=both)=>list(request(orders+'?page=1&view='+view+'&ref='+id.slice(-12),session));
  expect((await queue('invalid')).status).toBe(400);
  expect((await (await queue('mine')).json()).requests).toHaveLength(1);
  expect((await (await queue('quoted')).json()).requests).toHaveLength(1);
  const fresh={messageId:randomUUID(),message:'Can I change the time?'};
  expect((await buyer(fresh)).status).toBe(201);
  expect(await (await buyer({action:'review'})).json()).toMatchObject({status:'awaiting_merchant_review',quote:null});
  expect((await (await queue('quoted')).json()).requests).toHaveLength(0);
  const next=(await (await queue('awaiting_merchant_review',both2)).json()).requests[0];
  expect(next.reviewHistory[3].quote.totalCents).toBe(1899);
  expect(next.customerMessages).toHaveLength(2);
  expect(next.reviewVersion).toBe(6);
  expect((await review('decline',5)).status).toBe(409);
  expect((await review('quote',6)).status).toBe(409);
  expect((await review('decline',6)).status).toBe(200);
  expect((await (await queue('mine')).json()).requests).toHaveLength(0);
  expect(await (await buyer({action:'review'})).json()).toMatchObject({status:'declined',quote:null});
  expect((await review('quote',7)).status).toBe(409);
  const afterClose=(body:Record<string,unknown>)=>guest(new NextRequest('https://example.invalid/api/order-requests/message',{
    method:'POST',headers:{'content-type':'application/json','x-real-ip':'198.51.100.52'},
    body:JSON.stringify({requestId:id,email:'guest@example.invalid',...body})
  }));
  expect(await (await afterClose(fresh)).json()).toMatchObject({duplicate:true});
  expect(await (await afterClose({...fresh,messageId:randomUUID()})).json()).toMatchObject({code:'REQUEST_CLOSED'});
  const acceptedId='nonmarket_order_request_'+'4'.repeat(64);
  await saveRequest(state.db,{_id:acceptedId,requestHash:'another',customer:{email:'guest@example.invalid'},
    createdAt:new Date(),merchandiseTotalCents:1599,status:'awaiting_merchant_review',capacityReserved:false,paymentStatus:'not_charged'});
  const act=(action:string,version:number)=>status(request(orders,both,{...data,requestId:acceptedId,action,version,
    ...(action==='quote'?{quote:{taxCents:100,feeCents:200}}:{})},key,'PATCH'));
  for(const [version,action] of ['claim','availability','quote'].entries())expect((await act(action,version)).status).toBe(200);
  expect((await act('fulfill',3)).status).toBe(409);
  const accept={action:'confirm',requestId:acceptedId,version:3,totalCents:1899,accept:true};
  expect((await afterClose({...accept,email:'other@example.invalid'})).status).toBe(404);
  expect((await afterClose({...accept,totalCents:1})).status).toBe(409);
  expect((await afterClose({...accept,version:2})).status).toBe(409);
  expect(await (await afterClose(accept)).json()).toMatchObject({status:'customer_confirmed'});
  expect(await (await afterClose(accept)).json()).toMatchObject({duplicate:true});
  expect((await act('fulfill',4)).status).toBe(200);
  expect((await act('fulfill',5)).status).toBe(409);
  expect(await (await afterClose({action:'review',requestId:acceptedId})).json()).toMatchObject({status:'fulfilled',quote:{totalCents:1899}});
  const completed=JSON.parse((await state.db.execute({sql:'SELECT payload FROM tog_order_requests WHERE id=?',args:[acceptedId]})).rows[0].payload);
  expect(completed).toMatchObject({capacityReserved:false,paymentStatus:'not_charged',reviewVersion:5});
  // Use this same authenticated session to publish and withdraw a dated week.
  await state.db.execute('CREATE TABLE markets (id TEXT PRIMARY KEY, name TEXT, slug TEXT, active INTEGER)');
  await state.db.executeMultiple(await readFile(new URL('../../db/migrations/0031_weekly_menu_model.sql',import.meta.url),'utf8'));
  expect((await middleware(request('menus',both))).headers.get('x-middleware-next')).toBe('1');
  expect((await menus(request('menus',both))).status).toBe(200);
  vi.useFakeTimers({toFake:['Date']});
  try {
    vi.setSystemTime(new Date('2026-12-22T18:00:00Z'));
    const input={ title:'Test week',imageUrl:'https://example.invalid/menu.png',
      weekStart:'2026-12-21',weekEnd:'2026-12-27',linkedProducts:['calm-waters'] };
    expect((await saveMenu(request('menus',both,input))).status).toBe(403);
    const result=await saveMenu(request('menus',both,input,key));
    expect(result.status).toBe(201);
    const draft=(await result.json()).menu;
    expect((await (await current()).json()).menu).toBeNull();
    const change=(action:string, version:string)=>saveMenu(request('menus',both,
      {action,menuId:draft.id,expectedUpdatedAt:version},key));
    await state.db.execute(`INSERT INTO menus (id,title,image_url,week_start,week_end,active,archived,created_at,updated_at)
      VALUES ('legacy','Old menu','fixture','2026-09-14T12:00:00.000Z','2026-09-20T12:00:00.000Z',1,0,'old','old')`);
    await state.db.execute("UPDATE menus SET week_end='unknown' WHERE id='legacy'");
    expect((await change('publish',draft.updatedAt)).status).toBe(409);
    await state.db.execute("UPDATE menus SET week_end='2026-09-20T12:00:00.000Z' WHERE id='legacy'");
    const published=await change('publish',draft.updatedAt);
    expect((await state.db.execute("SELECT updated_at FROM menus WHERE id='legacy'")).rows[0].updated_at).toBe('old');
    expect(published.status).toBe(200);
    expect((await (await current()).json()).menu.linkedProducts).toEqual(['calm-waters']);
    expect((await change('unpublish',draft.updatedAt)).status).toBe(409);
    expect((await change('unpublish',(await published.json()).menu.updatedAt)).status).toBe(200);
    expect((await (await current()).json()).menu).toBeNull();
  } finally { vi.useRealTimers(); }
  const out=await logout();
  for (const name of ['admin_token','admin_csrf']) expect(out.cookies.get(name)?.maxAge).toBe(0);
  await state.db.execute('UPDATE tog_admin_users SET session_version=2');
  expect((await middleware(session)).status).toBe(401);
  expect((await me(session)).status).toBe(401);
  expect((await inbox(request('contact-messages',both))).status).toBe(401);
  vi.stubEnv('TURSO_STAGING_AUTH_TOKEN',randomUUID());
  expect(()=>requestDatabase()).toThrow('PREVIEW_BINDING_CHANGED');
});
