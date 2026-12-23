import { reviewSchema, reviewRequest } from '@/lib/commerce/request-review';
import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db-optimized';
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
  const params=new URL(request.url).searchParams;
  const page=Number(params.get('page')||1);
  const reference=(params.get('ref')||'').trim().toLowerCase();
  if(!Number.isSafeInteger(page)||page<1||page>10000||(reference&&!/^[a-f0-9]{12}$/.test(reference)))return fail('INVALID_FILTER');
  try{
    const {db}=await connectToDatabase();
    const rows=await db.collection('nonmarket_order_requests')
      .find({...(reference?{_id:{$regex:reference+'$'}}:{}),status:{$in:['awaiting_merchant_review','contacting_customer','awaiting_customer_changes','availability_checked','quoted','declined']}},
        {projection:{requestHash:0}})
      .sort({createdAt:-1,_id:1}).skip((page-1)*50).limit(51).toArray();
    return NextResponse.json({success:true,requests:rows.slice(0,50),more:rows.length>50,count:Math.min(50,rows.length)}, {headers});
  }catch{return fail('REQUEST_QUEUE_UNAVAILABLE',503);}
},{permission:PERMISSIONS.ORDERS_VIEW,resource:'nonmarket_order_requests',action:'view'});

export const PATCH=withAdminMiddleware(async(request)=>{
  let body:any;
  try{body=await request.json();}catch{return fail('INVALID_JSON',400);}
  if(body?.paymentStatus||body?.status)return fail('STATUS_REQUIRES_PAYMENT_VERIFICATION');
  const parsed=reviewSchema.safeParse(body);
  if(!parsed.success)return fail('INVALID_REVIEW');
  try{
    const {db}=await connectToDatabase();
    const result=await reviewRequest(db.collection('nonmarket_order_requests'),parsed.data,request.admin.id);
    if('error' in result)return fail(result.error||'UPDATE_FAILED',result.code||409);
    return NextResponse.json({success:true,...result,paymentStatus:'not_charged'}, {headers});
  }catch{return fail('REQUEST_UPDATE_UNAVAILABLE',503);}
},{permission:PERMISSIONS.ORDERS_UPDATE_STATUS,resource:'nonmarket_order_requests',action:'update'});
