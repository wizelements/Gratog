import { afterAll, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createClient } from '@libsql/client';
import { NextRequest } from 'next/server';

const state = vi.hoisted(()=>({db:null as any, loggedIn:false, verified:false, role:'admin', ack:vi.fn(), owner:vi.fn()}));
vi.mock('@/lib/commerce/request-database.mjs',()=>({requestDatabase:()=>state.db}));
vi.mock('@/lib/admin-session',()=>({getAdminSession:async()=>state.loggedIn?{id:'staff',role:state.role,email:'staff@example.invalid',sessionVersion:1}:null}));
vi.mock('@/lib/auth/unified-admin',()=>({}));
vi.mock('@/lib/auth/turso-admin-store.mjs',()=>({
  getTursoAdminClient:()=>state.db,ensureTursoAdminSchema:async()=>{},logTursoAdminEvent:async()=>{},
  verifyAdminInTurso:async()=>state.verified?{id:'staff',role:state.role}:null,
}));
vi.mock('@/lib/logger',()=>({logger:{info:vi.fn(),error:vi.fn(),warn:vi.fn()}}));
vi.mock('@/lib/commerce/request-notifications',()=>({acknowledgeRequest:state.ack,alertRequestOwner:state.owner}));
import { POST as receipt } from '@/app/api/order-requests/message/route';
import { POST } from '@/app/api/order-requests/route';
import { GET, PATCH } from '@/app/api/admin/nonmarket-order-requests/route';
import { checkCartLine, reviewCartSelection, readRequestLink } from '@/lib/commerce/request-options';
import { listRequests, saveRequest, updateRequestStatus } from '@/lib/commerce/turso-requests.mjs';

let folder:string;
beforeAll(async()=>{
  folder=await mkdtemp(join(tmpdir(),'tog-request-'));
  state.db=createClient({url:'file:'+join(folder,'disposable.db')});
});
afterAll(async()=>{state.db.close();await rm(folder,{recursive:true,force:true,maxRetries:6,retryDelay:200});});
beforeEach(()=>{state.loggedIn=false;state.verified=false;state.role='admin';state.ack.mockReset().mockResolvedValue(null);state.owner.mockReset().mockResolvedValue(undefined);});

const line={slug:'apg',quantity:1,expectedUnitPriceCents:1299,variationId:'WFUWO7VQM4BDOYPEBPENPAMP',size:'Regular'};
const valid={requestId:randomUUID(),items:[line],customer:{name:'Fixture',email:'fixture@example.invalid'},
  fulfillmentType:'delivery',address:{street:'123 Example Street',city:'Atlanta',state:'GA',zip:'30315'},
  deliveryTimeSlot:'12-15',preorderAcknowledged:true,confirmedFulfillment:true,preorderTermsVersion:'2026-10-31'};
let n=0;
const post=(body:unknown)=>POST(new NextRequest('http://localhost/api/order-requests',{method:'POST',body:JSON.stringify(body),
  headers:{'content-type':'application/json','x-real-ip':'192.0.2.'+(++n)}}));
const base='http://localhost/api/admin/nonmarket-order-requests';
const inbox=()=>GET(new NextRequest(base));
function edit(requestId:string,action:string,csrf=true,version=0){
  return PATCH(new NextRequest(base,{method:'PATCH',body:JSON.stringify(action==='paid'?{requestId,status:'paid'}:{requestId,action,version,note:'Operator verification'}),
    headers:{'content-type':'application/json',...(csrf?{'x-csrf-token':'test-only',cookie:'admin_csrf=test-only'}:{})}}));
}
describe('No-charge request, receipt and authorized merchant queue',()=>{
  it('isolates the receipt limit from a retried submission and still caps receipt attempts',async()=>{
    const call=()=>new NextRequest('https://example.invalid/api/order-requests/message',{
      method:'POST',headers:{'content-type':'application/json','x-real-ip':'198.51.100.45','x-forwarded-for':'198.51.100.45'},
      body:JSON.stringify({action:'review',requestId:'bad'})});
    for(let i=0;i<4;i++)await POST(call());
    for(let i=0;i<8;i++)expect((await receipt(call())).status).toBe(404);
    const limited=await receipt(call());
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe('60');
  });
  it.each([
    ['delivery',{country:'CA'}],['shipping',{countryCode:'US',country:'Canada'}],
    ['delivery',{state:'AL'}],['shipping',{zip:'10001'}],
  ] as const)('blocks conflicting %s destination %j before saving',async(fulfillmentType,extra)=>{
    const response=await post({...valid,requestId:randomUUID(),fulfillmentType,address:{...valid.address,...extra}});
    expect(response.status).toBe(422);
    if ('country' in extra) expect((await response.json()).code).toBe('GEORGIA_ONLY');
    expect(state.ack).not.toHaveBeenCalled();
    expect(state.owner).not.toHaveBeenCalled();
  });
  it('rejects stale prices, unsupported sizes, invalid quantities, archived items and market substitution before persistence',async()=>{
    const invalid=[
      { ...line,expectedUnitPriceCents:4796 },{ ...line,expectedUnitPriceCents:undefined },
      { ...line,size:'64 oz' },{...line,variationId:'VSZHBA37GKBBUNT5ESKGGBW2'},
      { ...line,marketId:'serenbe' },{ ...line,product:'herbal-vibe' },{ ...line,quantity:true },{ ...line,quantity:1.5 },{ ...line,slug:'pineapple-basil' },
      { ...line,slug:'nonexistent' },{ ...line,variant:{id:'large'} },
    ];
    for (const item of invalid) expect((await post({...valid,items:[item]})).status).toBe(422);
    expect((await post({...valid,market:'serenbe'})).status).toBe(422);
    const onlyMarket=await post({...valid,items:[{slug:'kissed-by-gods',quantity:1,expectedUnitPriceCents:1199}]});
    expect((await onlyMarket.json()).code).toBe('MARKET_FLOW_REQUIRED');
    expect(state.ack).not.toHaveBeenCalled();
    expect(state.owner).not.toHaveBeenCalled();
  });
  it('keeps an exact variation, displayed estimate and delivery choice and protects the inbox',async()=>{
    const request={...valid,requestId:randomUUID()};
    const saved=await post(request);
    expect(saved.status).toBe(201);
    const data=await saved.json();
    expect(data).toMatchObject({success:true,paymentStatus:'not_charged',merchandiseTotalCents:1299,emailStatus:'unavailable'});
    expect(data.items[0]).toMatchObject({variationId:line.variationId,size:'Regular',unitPriceCents:1299});
    expect((await post(request)).status).toBe(200);
    expect((await post({...request,items:[{...line,quantity:2}]})).status).toBe(409);
    expect(state.ack).toHaveBeenCalledTimes(1);
    expect(state.owner).toHaveBeenCalledTimes(1);
    expect((await inbox()).status).toBe(401);
    state.loggedIn=true;
    expect((await inbox()).status).toBe(401);
    state.verified=true;
    const result=await inbox();
    expect(result.status).toBe(200);
    const {requests}=await result.json();
    const row=requests.find((r:any)=>r._id===data.requestId);
    expect(row).toMatchObject({fulfillmentType:'delivery',capacityReserved:false,paymentStatus:'not_charged',
      deliveryTimeSlot:'12-15',squareOrderId:null,squarePaymentId:null,customerContact:{email:{deliveryVerified:false}}});
    expect(row.requestHash).toBeUndefined();
    expect(row.items).toEqual(data.items);
    expect((await edit(row._id,'claim',false)).status).toBe(403);
    state.role='viewer';
    expect((await edit(row._id,'claim')).status).toBe(403);
    state.role='admin';
    expect((await edit(row._id,'paid')).status).toBe(422);
    expect((await edit(row._id,'claim')).status).toBe(200);
    expect((await edit(row._id,'decline',true,1)).status).toBe(200);
    expect((await edit(row._id,'claim',true,2)).status).toBe(409);
    expect((await edit(row._id,'claim')).status).toBe(409);
  });
  it('persists one row on concurrent retries, denies paid transitions and never stores a charged record',async()=>{
    const request={...valid,requestId:randomUUID()};
    const responses=await Promise.all(Array.from({length:12},()=>post(request)));
    expect(responses.filter(r=>r.status===201)).toHaveLength(1);
    expect(responses.filter(r=>r.status===200)).toHaveLength(11);
    expect(state.owner).toHaveBeenCalledTimes(1);
    const rows=await listRequests(state.db,null);
    expect(rows.filter((r:any)=>r.requestId===request.requestId)).toHaveLength(1);
    const row=rows[0];
    expect(await updateRequestStatus(state.db,row._id,'paid','test')).toBe('STATUS_REQUIRES_PAYMENT_VERIFICATION');
    await expect(saveRequest(state.db,{...row,createdAt:new Date(),requestHash:'test',_id:'prohibited',paymentStatus:'paid'})).rejects.toThrow();
  });
  it('does not acknowledge failed storage, and keeps a saved request when notices fail',async()=>{
    const original=state.db;
    state.db={batch:async()=>{throw Error('storage unavailable')}};
    try{expect((await post({...valid,requestId:randomUUID()})).status).toBe(503);}finally{state.db=original;}
    expect(state.ack).not.toHaveBeenCalled();
    state.ack.mockRejectedValue(Error('provider unavailable'));
    state.owner.mockRejectedValue(Error('provider unavailable'));
    const response=await post({...valid,requestId:randomUUID()});
    expect(response.status).toBe(201);
    expect((await response.json()).emailStatus).toBe('unavailable');
  });
  it('preserves size, market and price conflicts at cart review',()=>{
    const cart={...line,name:'Always Pursue Gratitude',price:12.99,priceCents:1299};
    expect(checkCartLine(cart)).toBe('ok');
    expect(checkCartLine({...cart,variantLabel:'Regular',size:'64 oz'})).toBe('size');
    expect(checkCartLine({...cart,variant:{id:'legacy-large',name:'64 oz',price:47.96}})).toBe('size');
    expect(checkCartLine({...cart,catalogObjectId:'unrelated'})).toBe('size');
    expect(checkCartLine({...cart,slug:'kissed-by-gods'})).toBe('market');
    expect(checkCartLine({...cart,price:47.96})).toBe('price');
    expect(checkCartLine({...cart,marketExclusive:true})).toBe('market');
    expect(checkCartLine({...cart,variationId:'VSZHBA37GKBBUNT5ESKGGBW2',size:'64 oz',price:47.96,priceCents:4796})).toBe('size');
  });
  it('never promotes contradictory sizes even on market-only carts',()=>{
    const cart={slug:'kissed-by-gods',name:'Kissed by Gods',marketExclusive:true,
      variationId:'VSZHBA37GKBBUNT5ESKGGBW2',priceCents:4796,price:47.96,size:'64oz'};
    expect(checkCartLine(cart)).toBe('market');
    expect(reviewCartSelection(cart)).toEqual({label:'64 oz',seenCents:4796,conflict:false});
    for(const line of [{...cart,variantLabel:'16 oz'},{...cart,variationId:'24IR66LLZDKD2NMM3FI4JKPG'},
      {...cart,catalogObjectId:'unrelated'}]) {
      expect(checkCartLine(line)).toBe('size');
      expect(reviewCartSelection(line)).toEqual({label:undefined,seenCents:undefined,conflict:true});
    }
    expect(reviewCartSelection({...cart,priceCents:1199}).seenCents).toBeUndefined();
  });
  it('guards repeated and contradictory saved-link fields, including aliases and fulfillment',()=>{
    const read=(s:string)=>readRequestLink(new URLSearchParams(s),'kissed-by-gods');
    for(const query of ['market=x&marketId=y','fulfillment=unknown','product=x&product=y',
      'variantId=A&variantId=B','price=11.99&seenCents=4796','price=abc','market=serenbe&fulfillment=delivery',
      'size=16oz&variationId=VSZHBA37GKBBUNT5ESKGGBW2','variant=16oz&variation=64oz','size=']) {
      expect(read(query).ambiguous,query).toBe(true);
    }
    expect(read('size=64oz&variationId=VSZHBA37GKBBUNT5ESKGGBW2&price=47.96&market=serenbe'))
      .toMatchObject({selection:'64 oz',market:'serenbe',displayed:4796,ambiguous:false,carriesSize:true,carriesPrice:true});
    expect(read('variationId=VSZHBA37GKBBUNT5ESKGGBW2').selection).toBe('64 oz');
    expect(read('price=11.99').carriesPrice).toBe(true);
  });
  it('retains the owner-confirmed Herbal Vibe website estimate and rejects the other channel price',async()=>{
    const herb={slug:'herbal-vibe',quantity:1,variationId:'AS4OJS33FJEHZMJ5W24IJ6TV',size:'Regular'};
    const send=(cents:number)=>post({...valid,requestId:randomUUID(),items:[{...herb,expectedUnitPriceCents:cents}]});
    expect((await send(1499)).status).toBe(422);
    const saved=await send(1599);
    expect(saved.status).toBe(201);
    expect((await saved.json()).items[0]).toMatchObject({...herb,unitPriceCents:1599});
  });
});
