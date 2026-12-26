'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { adminFetch } from '@/lib/admin-fetch';

type RequestRow={
  assignedTo?:string;reviewVersion?:number;
  reviewHistory?:Array<{at:string;actor:string;note:string;action:string;version:number;quote?:{totalCents:number}}>;
  _id:string;createdAt:string;status:string;paymentStatus:string;
  customer:{name:string;email:string;phone?:string};
  items:Array<{slug:string;name:string;quantity:number;unitPriceCents:number}>;
  merchandiseTotalCents:number;fulfillmentType:string;
  pickup?:{locationId:string;date:string};
  deliveryAddress?:{street:string;city:string;state:string;zip:string};
  shippingAddress?:{street:string;city:string;state:string;zip:string};
  deliveryTimeSlot?:string;
  customerContact?:{email?:{status?:string;deliveryVerified?:boolean}};
  customerMessages?:Array<{messageId:string;message:string;createdAt:string;source:'website_form';squareSmsSent:false}>;
};

const actions=[
  ['claim','Assign to me'],['note','Record note'],['availability','Confirm availability'],
  ['correction','Request changes'],['quote','Publish quote on receipt'],['decline','Decline'],['fulfill','Record completed handoff'],
];

export default function MerchantOrderRequestsPage(){
  const [rows,setRows]=useState<RequestRow[]>([]);
  const [busy,setBusy]=useState('');
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');

  const [page,setPage]=useState(1);
  const [view,setView]=useState('all');
  const [reviewer,setReviewer]=useState('');
  const [more,setMore]=useState(false);
  const [reference,setReference]=useState('');
  const [search,setSearch]=useState('');
  const reload=useCallback(async()=>{
    setLoading(true);setError('');
    try{
      const response=await adminFetch('/api/admin/nonmarket-order-requests?page='+page+'&view='+encodeURIComponent(view)+'&ref='+encodeURIComponent(reference),{
        credentials:'same-origin',cache:'no-store',
      });
      const data=await response.json().catch(()=>({}));
      if([401,403].includes(response.status)){setRows([]);throw new Error('Sign in with order-view permissions to access this inbox.');}
      if(!response.ok||!data.success||!Array.isArray(data.requests))throw new Error('Inbox unavailable. Previous results may be out of date.');
      setReviewer(data.reviewer||'');
      setMore(!!data.more);
      setRows(data.requests||[]);
    }catch(e){setError(e instanceof Error?e.message:'Order queue unavailable.');}
    finally{setLoading(false);}
  },[page,reference,view]);
  useEffect(()=>{void reload();},[reload]);

  async function review(event:FormEvent<HTMLFormElement>,row:RequestRow){
    event.preventDefault();
    if(busy||loading)return;
    const requestId=row._id;
    const fields=new FormData(event.currentTarget);
    const action=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
    if(!action)return;
    if(action==='fulfill'&&!confirm('Has the customer received the items? This closes the request without taking payment.'))return;
    if(action==='decline'&&!confirm('Decline this request permanently?'))return;
    const quote=action==='quote'?{
      taxCents:Math.round(Number(fields.get('tax'))*100),
      feeCents:Math.round(Number(fields.get('fee'))*100),
    }:undefined;
    if(quote&&(!fields.get('tax')||!fields.get('fee'))){setError('Enter verified tax and fees. Enter 0 for none.');return;}
    setBusy(requestId);setError('');
    try{
      const response=await adminFetch('/api/admin/nonmarket-order-requests',{
        method:'PATCH',credentials:'same-origin',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({requestId,action,version:row.reviewVersion??0,note:fields.get('note'),quote}),
      });
      const data=await response.json().catch(()=>({}));
      if(response.status===409)throw new Error('Refresh and review the latest messages. Assign the request to yourself before making changes.');
      if(!response.ok||!data.success)throw new Error(data.code||'Update was not saved.');
      await reload();
    }catch(e){setError(e instanceof Error?e.message:'Unable to update.');}
    finally{setBusy('');}
  }
  return <main className="mx-auto max-w-5xl space-y-6 px-4 py-8">
    <header>
      <p className="text-xs font-semibold uppercase tracking-widest text-emerald-800">Taste of Gratitude Admin</p>
      <h1 className="mt-2 text-3xl font-bold">Customer order requests</h1>
      <p className="mt-3 text-sm leading-6 text-stone-700">
        These website requests are unpaid and unreserved.
        Confirm real bottles, current batch capacity, customer fulfillment details,
        eligible shipping and every fee before offering a Square payment link.
        Follow up through your Square Messages inbox after a customer-initiated conversation
        or through an authorized business email channel.
      </p>
      <button type="button" disabled={loading||!!busy} onClick={()=>void reload()} className="mt-4 rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white">Refresh requests</button>
      <form className="mt-5 flex flex-wrap items-center gap-3" onSubmit={event=>{event.preventDefault();setPage(1);setReference(search.trim());}}>
        <label>Queue <select className="min-h-11 max-w-full rounded-lg border p-2" disabled={loading||!!busy}
          value={view} onChange={e=>{setView(e.target.value);setPage(1);}}>
          <option value="all">All requests</option>
          <option value="unassigned">Unassigned</option>
          <option value="mine">My open requests</option>
          <option value="awaiting_merchant_review">New requests and replies</option>
          <option value="awaiting_customer_changes">Waiting for customer</option>
          <option value="availability_checked">Ready to quote</option>
          <option value="quoted">Quote published</option>
          <option value="customer_confirmed">Customer confirmed</option>
          <option value="fulfilled">Fulfilled</option>
          <option value="declined">Declined</option>
        </select></label>
        <label>Receipt reference <input type="search" className="rounded-lg border p-2" value={search} onChange={e=>setSearch(e.target.value)} pattern="[A-Fa-f0-9]{12}" maxLength={12}/></label>
        <button disabled={loading||!!busy} className="min-h-11 underline">Find request</button>
        <button type="button" disabled={loading||!!busy} onClick={()=>{setPage(1);setReference('');setSearch('');setView('all');}}>Show all</button>
      </form>
      <div className="flex items-center gap-4">
        <button className="min-h-11 disabled:opacity-50" disabled={loading||!!busy||page===1} onClick={()=>setPage(page-1)}>Previous</button>
        Page {page}
        <button className="min-h-11 disabled:opacity-50" disabled={loading||!!busy||!more} onClick={()=>setPage(page+1)}>Next</button>
      </div>
    </header>
    {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">{error}</p>}
    {loading?<p role="status" className="text-sm">Loading secure customer requests…</p>:
      !rows.length?error?null:<p className="rounded-xl border border-stone-200 bg-white p-6 text-sm">No requests match this view.</p>:
      <section className="space-y-4" aria-label="Unpaid customer requests">
        {rows.map(row=><article key={row._id} className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2 className="text-lg font-bold">Request {row._id.slice(-12)}</h2>
            <span className="rounded-lg bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-950">{row.status.replaceAll('_',' ')} · unpaid</span>
          </div>
          <p className="mt-2 text-sm">{row.customer?.name} · <a className="underline" href={`mailto:${row.customer?.email}`}>{row.customer?.email}</a>
          {row.customer?.phone?<> · {row.customer.phone}</>:null}</p>
          <p className="mt-1 text-xs text-stone-600">Submitted {row.createdAt?new Date(row.createdAt).toLocaleString():'recently'} · email provider status: {row.customerContact?.email?.status||'unverified'}</p>
          <ul className="mt-4 space-y-1 border-t pt-3">
            {(row.items||[]).map(item=><li key={item.slug} className="flex justify-between gap-3 text-sm">
              <span>{item.quantity} × {item.name}</span><span>${((item.unitPriceCents*item.quantity)/100).toFixed(2)}</span>
            </li>)}
          </ul>
          <p className="mt-2 text-sm font-semibold">Merchandise estimate: ${(row.merchandiseTotalCents/100).toFixed(2)} before taxes/fees</p>
          <p className="mt-2 text-sm">Requested method: {row.fulfillmentType}
          {row.pickup?.date?` · ${row.pickup.date} at ${row.pickup.locationId}`:''}
          {row.deliveryTimeSlot?` · ${row.deliveryTimeSlot}`:''}</p>
          {(row.deliveryAddress||row.shippingAddress)&&<p className="mt-1 text-sm text-stone-700">
            {(row.deliveryAddress||row.shippingAddress)?.street}, {(row.deliveryAddress||row.shippingAddress)?.city},
            {' '}{(row.deliveryAddress||row.shippingAddress)?.state} {(row.deliveryAddress||row.shippingAddress)?.zip}
          </p>}
          {Array.isArray(row.customerMessages) && row.customerMessages.length > 0 && (
            <section aria-label="Customer website messages" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <h3 className="font-semibold text-emerald-950">Customer website messages ({row.customerMessages.length})</h3>
              <p className="mt-1 text-xs leading-5 text-emerald-950">
                Saved on this order request, not delivered by Square SMS.
                Reply using the customer's authorized contact email.
              </p>
              <ul className="mt-3 space-y-3">
                {row.customerMessages.map(message => (
                  <li key={message.messageId} className="rounded-lg border border-emerald-100 bg-white p-3">
                    <p className="whitespace-pre-wrap break-words text-sm text-stone-900">{message.message}</p>
                    <p className="mt-2 text-xs text-stone-600">
                      {message.createdAt ? new Date(message.createdAt).toLocaleString() : 'Recently'} · Website inbox
                    </p>
                  </li>
                ))}
              </ul>
              <a className="mt-3 inline-block rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white"
                href={`mailto:${encodeURIComponent(row.customer.email)}?subject=${encodeURIComponent('Taste of Gratitude request ' + row._id.slice(-12))}`}>
                Reply by email
              </a>
            </section>
          )}
          <div className="mt-4 rounded-xl bg-stone-50 p-4">
            <h3 className="font-semibold">Review history</h3>
            <p className="break-all text-sm">Assigned to {row.assignedTo||'nobody yet'}</p>
            <ol>{row.reviewHistory?.map(entry=><li className="mt-3 break-words text-sm" key={entry.version}>
              {new Date(entry.at).toLocaleString()} · {entry.actor} · {entry.action}
              {entry.quote&&<strong> · ${(entry.quote.totalCents/100).toFixed(2)}</strong>}
              <p>{entry.note}</p>
            </li>)}</ol>
          </div>
          {!['fulfilled','declined'].includes(row.status)&&<form onSubmit={event=>review(event,row)} className="mt-4 space-y-3">
            <label className="block">Internal note or customer-approved correction
              <textarea className="mt-1 block w-full rounded-lg border p-2" name="note" required maxLength={800}/>
            </label>
            <p className="text-sm">Assign this request to yourself first. Confirm availability for the original items. A different basket requires a fresh request. Only a published quote and status appear on the customer receipt. No email or SMS is sent here.</p>
            {row.status==='availability_checked'&&<fieldset className="flex flex-wrap gap-4">
              <legend>Verified additions to the original estimate</legend>
              <label>Tax ($) <input name="tax" type="number" min="0" step="0.01" className="w-28 rounded border p-2"/></label>
              <label>Fees ($) <input name="fee" type="number" min="0" step="0.01" className="w-28 rounded border p-2"/></label>
            </fieldset>}
            <div className="flex flex-wrap gap-2">
              {actions.filter(([value])=>row.status==='customer_confirmed'
                ?row.assignedTo===reviewer&&['fulfill','note'].includes(value)
                :value==='fulfill'?false:value==='claim'?row.assignedTo!==reviewer:(row.assignedTo===reviewer&&(value!=='quote'||row.status==='availability_checked'))).map(([value,label])=>
                <button type="submit" key={value} value={value} disabled={!!busy||loading} className="min-h-11 rounded-lg border px-3 font-semibold disabled:opacity-50">{label}</button>)}
            </div>
          </form>}
          <p className="mt-3 text-xs leading-5 text-stone-600">A status note is not payment evidence. Never mark a customer order paid until Square verifies payment.</p>
        </article>)}
      </section>}
  </main>;
}
