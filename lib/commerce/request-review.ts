import { z } from 'zod';

const amount=z.number().int().min(0).max(9999999);
const quote=z.object({taxCents:amount,feeCents:amount}).strict();
export const reviewSchema=z.object({
  requestId:z.string().regex(/^nonmarket_order_request_[a-f0-9]{64}$/),
  version:z.number().int().min(0),
  action:z.enum(['claim','note','availability','correction','quote','decline','fulfill']),
  note:z.string().trim().min(1).max(800),
  quote:quote.optional(),
}).strict().refine(value=>(value.action==='quote')===!!value.quote);

// One conditional write covers ownership, the latest buyer reply, the audit
// entry and the current quote. The original request and prices are immutable.
export async function reviewRequest(db:any,input:z.infer<typeof reviewSchema>,actor:string){
  const {requestId,version,action,note}=input;
  const read=await db.execute({sql:'SELECT payload FROM tog_order_requests WHERE id=?',args:[requestId]});
  const snapshot=read.rows[0]?.payload;
  const previous=snapshot?JSON.parse(snapshot):null;
  if(!previous)return {error:'REQUEST_NOT_FOUND',code:404};
  if(previous.paymentStatus!=='not_charged'||previous.capacityReserved!==false||
    ['declined','fulfilled'].includes(previous.status)||(previous.reviewVersion??0)!==version)
    return {error:'STALE_OR_CLOSED',code:409};
  if(previous.status==='customer_confirmed'&&!['fulfill','note'].includes(action))
    return {error:'CONFIRMED_REQUEST_LOCKED',code:409};
  if(action==='fulfill'&&(previous.status!=='customer_confirmed'||!previous.customerConfirmation||
      previous.customerConfirmation.totalCents!==previous.finalQuote?.totalCents))
    return {error:'CONFIRMATION_REQUIRED',code:409};
  if(action!=='claim'&&previous.assignedTo!==actor)return {error:'CLAIM_FIRST',code:409};
  const now=new Date();
  const changes:Record<string,unknown>={lastMerchantActor:actor,lastMerchantActionAt:now};
  if(action==='fulfill'){
    changes.status='fulfilled';
    changes.fulfilledAt=now;
  }
  if(action==='claim')changes.assignedTo=actor;
  if(action==='availability')changes.status='availability_checked';
  if(action==='correction')changes.status='awaiting_customer_changes';
  if(action==='decline')changes.status='declined';
  if(['decline','correction','availability'].includes(action))changes.finalQuote=null;
  if(action==='quote'&&input.quote){
    if(previous.items?.some((item:any)=>item.slug==='soursop-chai-gel'))return {error:'PRICE_NOT_APPROVED',code:409};
    if(previous.status!=='availability_checked'||!Number.isSafeInteger(previous.merchandiseTotalCents)||
       previous.merchandiseTotalCents<=0)return {error:'CHECK_AVAILABILITY_FIRST',code:409};
    const {taxCents,feeCents}=input.quote;
    changes.status='quoted';
    changes.finalQuote={taxCents,feeCents,merchandiseCents:previous.merchandiseTotalCents,
      totalCents:previous.merchandiseTotalCents+taxCents+feeCents,currency:'USD',issuedAt:now};
  }
  const history={actor,action,note,at:now,version:version+1,
    ...(action==='quote'?{quote:changes.finalQuote}:{}),notificationSent:false};
  const updated={...previous,...changes,reviewVersion:version+1,reviewHistory:[...(previous.reviewHistory||[]),history]};
  const result=await db.execute({sql:'UPDATE tog_order_requests SET payload=? WHERE id=? AND payload=?',
    args:[JSON.stringify(updated),requestId,snapshot]});
  if(Number(result.rowsAffected)!==1)return {error:'STALE_OR_CLOSED',code:409};
  return {version:version+1,status:updated.status};
}
