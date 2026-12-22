import { NextResponse } from 'next/server';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { ensureTursoAdminSchema, verifyAdminInTurso } from '@/lib/auth/turso-admin-store.mjs';
import { ensureRequests, listRequests, updateRequestStatus } from '@/lib/commerce/turso-requests.mjs';
import { withAdminMiddleware } from '@/lib/middleware/admin';
import { PERMISSIONS } from '@/lib/security';

export const dynamic='force-dynamic';
export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store'};
const fail=(code:string,status=422)=>NextResponse.json({success:false,code}, {status,headers});

/**
 * Merchant queue of genuine uncharged multi-item website requests.
 * Only authorized admins may see customer contact details. No button in this
 * API can mark an order paid: Square payment webhooks remain authoritative.
 */
export const GET=withAdminMiddleware(async(request)=>{
  try{
    const db=requestDatabase();
    if (process.env.VERCEL_ENV === 'production') await ensureTursoAdminSchema(db);
    if(!await verifyAdminInTurso(db,request.admin))return fail('SESSION_EXPIRED',401);
    const at=request.nextUrl.searchParams.get('beforeAt');
    const id=request.nextUrl.searchParams.get('beforeId');
    if((at===null)!==(id===null)||(at!==null&&(!/^\d+$/.test(at)||!Number.isSafeInteger(Number(at))||
      !/^nonmarket_order_request_[a-f0-9]{64}$/.test(id||''))))return fail('INVALID_CURSOR',400);
    await ensureRequests(db);
    const rows=await listRequests(db,at===null?null:{at:Number(at),id});
    return NextResponse.json({success:true,requests:rows,count:rows.length}, {headers});
  }catch{return fail('REQUEST_QUEUE_UNAVAILABLE',503);}
},{permission:PERMISSIONS.ORDERS_VIEW,resource:'nonmarket_order_requests',action:'view'});

export const PATCH=withAdminMiddleware(async(request)=>{
  let body:any;
  try{body=await request.json();}catch{return fail('INVALID_JSON',400);}
  const id=typeof body?.requestId==='string'?body.requestId:'';
  const status=typeof body?.status==='string'?body.status:'';
  if(!/^nonmarket_order_request_[a-f0-9]{64}$/.test(id))return fail('INVALID_REQUEST_ID');
  const allowed=['contacting_customer','awaiting_customer_changes','declined'];
  if(!allowed.includes(status))return fail('STATUS_REQUIRES_PAYMENT_VERIFICATION');
  try{
    const db=requestDatabase();
    if (process.env.VERCEL_ENV === 'production') await ensureTursoAdminSchema(db);
    if(!await verifyAdminInTurso(db,request.admin))return fail('SESSION_EXPIRED',401);
    await ensureRequests(db);
    const result=await updateRequestStatus(db,id,status,request.admin.email);
    if(result!=='updated')return fail(result,result==='REQUEST_NOT_FOUND'?404:409);
    return NextResponse.json({success:true,requestId:id,status,paymentStatus:'not_charged'}, {headers});
  }catch{return fail('REQUEST_UPDATE_UNAVAILABLE',503);}
},{permission:PERMISSIONS.ORDERS_UPDATE_STATUS,resource:'nonmarket_order_requests',action:'update'});
