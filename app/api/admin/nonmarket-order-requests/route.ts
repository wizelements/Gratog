import { reviewSchema, reviewRequest } from '@/lib/commerce/request-review';
import { NextResponse } from 'next/server';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { ensureTursoAdminSchema, verifyAdminInTurso } from '@/lib/auth/turso-admin-store.mjs';
import { ensureRequests, listRequests } from '@/lib/commerce/turso-requests.mjs';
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
    if(request.nextUrl.searchParams.has('page')){
      const params=request.nextUrl.searchParams;
      const page=Number(params.get('page'));
      const ref=(params.get('ref')||'').toLowerCase().trim();
      if(!Number.isSafeInteger(page)||page<1||page>10000||(ref&&!/^[a-f0-9]{12}$/.test(ref)))return fail('INVALID_FILTER',400);
      const view=params.get('view')||'all';
      const states=['awaiting_merchant_review','awaiting_customer_changes','availability_checked','quoted','customer_confirmed','fulfilled','declined'];
      if(!['all','mine','unassigned',...states].includes(view))return fail('INVALID_FILTER',400);
      const found=await db.execute({sql:`SELECT payload FROM tog_order_requests
        WHERE (? = 0 OR substr(id,-12)=?) AND (
          ?='all' OR json_extract(payload,'$.status')=? OR
          (?='mine' AND json_extract(payload,'$.assignedTo')=? AND json_extract(payload,'$.status') NOT IN ('declined','fulfilled')) OR
          (?='unassigned' AND json_extract(payload,'$.assignedTo') IS NULL AND json_extract(payload,'$.status') NOT IN ('declined','fulfilled')))
        ORDER BY created_at DESC,id DESC LIMIT 51 OFFSET ?`,
        args:[ref?1:0,ref,view,view,view,request.admin.id,view,(page-1)*50]});
      return NextResponse.json({success:true,reviewer:request.admin.id,more:found.rows.length>50,requests:found.rows.slice(0,50).map((r:any)=>JSON.parse(r.payload))},{headers});
    }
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
  if(body?.paymentStatus||body?.status)return fail('STATUS_REQUIRES_PAYMENT_VERIFICATION');
  const parsed=reviewSchema.safeParse(body);
  if(!parsed.success)return fail('INVALID_REVIEW');
  try{
    const db=requestDatabase();
    if (process.env.VERCEL_ENV === 'production') await ensureTursoAdminSchema(db);
    if(!await verifyAdminInTurso(db,request.admin))return fail('SESSION_EXPIRED',401);
    await ensureRequests(db);
    const result=await reviewRequest(db,parsed.data,request.admin.id);
    if('error' in result)return fail(result.error||'UPDATE_FAILED',result.code||409);
    return NextResponse.json({success:true,...result,paymentStatus:'not_charged'}, {headers});
  }catch{return fail('REQUEST_UPDATE_UNAVAILABLE',503);}
},{permission:PERMISSIONS.ORDERS_UPDATE_STATUS,resource:'nonmarket_order_requests',action:'update'});
