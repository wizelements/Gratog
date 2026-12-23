import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { connectToDatabase } from '@/lib/db-optimized';
import { rateLimitByIp } from '@/lib/rate-limit';

export const dynamic='force-dynamic';
const input=z.object({
  email:z.string().trim().email().max(254).transform(v=>v.toLowerCase()),
  preference:z.enum(['mixed','drinks','gels','shots']),
  waitlistConsent:z.literal(true),
}).strict();
const headers={'Cache-Control':'private, no-store'};
const fail=(error:string,status:number)=>NextResponse.json({success:false,error},{status,headers});

// This endpoint has a single purpose even on a host configured for payments.
export async function POST(request:NextRequest){
  if(!(await rateLimitByIp(request,10)).ok) return fail('Please try again later.',429);
  const parsed=input.safeParse(await request.json().catch(()=>null));
  if(!parsed.success) return fail('Check your email and confirm the waitlist permission.',400);
  const {email,preference}=parsed.data;
  const id='box_interest_'+createHash('sha256').update(email).digest('hex');
  const now=new Date();
  try{
    const {db}=await connectToDatabase();
    await db.collection('subscription_intents').updateOne({_id:id,status:'waitlist',source:'box_interest_v1'},{
      $setOnInsert:{email,createdAt:now,billingStatus:'not_enrolled',amountDue:0},
      $set:{preference,updatedAt:now,consentAt:now,consentPurpose:'box_availability_only'},
    },{upsert:true});
    return NextResponse.json({success:true,status:'waitlist',billingStatus:'not_enrolled'},{headers});
  }catch{return fail('We could not confirm your place. Please try again.',503);}
}
