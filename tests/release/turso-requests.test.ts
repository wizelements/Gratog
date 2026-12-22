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
import { POST } from '@/app/api/order-requests/route';
import { GET, PATCH } from '@/app/api/admin/nonmarket-order-requests/route';
import { checkCartLine } from '@/lib/commerce/request-options';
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
function edit(requestId:string,status:string,csrf=true){
  return PATCH(new NextRequest(base,{method:'PATCH',body:JSON.stringify({requestId,status}),
    headers:{'content-type':'application/json',...(csrf?{'x-csrf-token':'test-only',cookie:'admin_csrf=test-only'}:{})}}));
}
describe('No-charge request, receipt and authorized merchant queue',()=>{
  it('rejects stale prices, unsupported sizes, invalid quantities, archived items and market substitution before persistence',async()=>{
    const invalid=[
      { ...line,expectedUnitPriceCents:4796 },{ ...line,expectedUnitPriceCents:undefined },
      { ...line,size:'64 oz' },{...line,variationId:'VSZHBA37GKBBUNT5ESKGGBW2'},
      { ...line,quantity:true },{ ...line,quantity:1.5 },{ ...line,slug:'pineapple-basil' },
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
    expect((await edit(row._id,'contacting_customer',false)).status).toBe(403);
    state.role='viewer';
    expect((await edit(row._id,'contacting_customer')).status).toBe(403);
    state.role='admin';
    expect((await edit(row._id,'paid')).status).toBe(422);
    expect((await edit(row._id,'contacting_customer')).status).toBe(200);
    expect((await edit(row._id,'declined')).status).toBe(200);
    expect((await edit(row._id,'contacting_customer')).status).toBe(409);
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
});
