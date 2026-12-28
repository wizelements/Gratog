'use client';

import { SERENBE_PICKUP } from '@/data/serenbe-pickup';
import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { validateGeorgiaDestination } from '@/lib/georgia-orders';
import Link from 'next/link';
import OrderRequestMessage from '@/components/checkout/OrderRequestMessage';
import { marketInquiryOnly, readRequestLink, requestOption, requestProductKey } from '@/lib/commerce/request-options';
import { approvedUnitPriceCents } from '@/lib/merchant-pricing';
import { initialRequestFulfillment, sizeInquiryHref } from '@/lib/request-handoff.mjs';

const FLAVORS = [
  {slug:'calm-waters',name:'Calm Waters'},
  {slug:'supplemint',name:'SuppleMint'},
  {slug:'gracious-roots',name:'Gracious Roots'},
  {slug:'kissed-by-gods',name:'Kissed by Gods'},
  {slug:'melon-rita',name:'Melon Rita'},
  {slug:'passion-guava-pineapple',name:'Passion Guava Pineapple Lemonade'},
  {slug:'apg',name:'Always Pursue Gratitude'},
  {slug:'herbal-vibe',name:'Herbal Vibe'},
  {slug:'soursop-chai-gel',name:'Soursop Chai Gel (16 oz)'},
] as const;
const pricedFlavors=FLAVORS.flatMap(item=>{
  const cents=approvedUnitPriceCents(item);
  return cents && Number.isSafeInteger(cents) && cents>0 ? [{...item,price:cents/100}] : [];
});
const MENU=pricedFlavors.filter(item=>!marketInquiryOnly(item.slug));
const MARKET=pricedFlavors.filter(item=>marketInquiryOnly(item.slug));
type Method='pickup'|'delivery'|'shipping';
const inputClass='mt-1 w-full rounded-md border border-stone-400 bg-white px-3 py-3 text-stone-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#234333]';

function ReceiptStatus({id,email,confirmed=false}:{id:string;email:string;confirmed?:boolean}){
  const [canReply,setCanReply]=useState(confirmed);
  const revision=useRef(0);
  const [message,setMessage]=useState('');
  const [checking,setChecking]=useState(false);
  const [offer,setOffer]=useState<{version:number;totalCents:number}|null>(null);
  async function refresh(accept=false){
    const current=offer;
    setOffer(null);
    const started=revision.current;
    setChecking(true);
    try{
      const response=await fetch('/api/order-requests/message',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:accept?'confirm':'review',requestId:id,email,...(accept?{...current,accept:true}:{})})});
      const data=await response.json();
      if(revision.current!==started)return;
      setCanReply(Boolean(response.ok&&data.success&&!['customer_confirmed','fulfilled','declined'].includes(data.status)));
      if(response.status===409){setMessage('This quote changed. Check the latest status before confirming.');return;}
      if(response.status===429){setMessage('Please wait a minute before checking again.');return;}
      if(response.status===404){setMessage('Check your private receipt code and the email you used.');return;}
      if(!response.ok||!data.success)throw new Error();
      const labels:Record<string,string>={
        customer_confirmed:'Quote accepted. Wait for pickup or delivery arrangements before traveling.',
        fulfilled:'Our team recorded fulfillment.',
        declined:'This request was declined.',awaiting_customer_changes:'Our team needs more details. Please contact us below.',
        availability_checked:'Availability checked. A quote is still pending.',quoted:'Your quote is ready.',
      };
      const q=data.quote;
      if(data.status==='quoted'&&q&&Number.isSafeInteger(data.version))setOffer({version:data.version,totalCents:q.totalCents});
      const dollars=(cents:number)=>'$'+(cents/100).toFixed(2);
      setMessage((labels[data.status]||'Your request is under review.')+
        (q?' Items '+dollars(q.merchandiseCents)+', tax '+dollars(q.taxCents)+', fees '+dollars(q.feeCents)+', total '+dollars(q.totalCents)+'.':'')+
        (data.updatedAt?' Updated '+new Date(data.updatedAt).toLocaleString()+'.':'')+' No charge or hold.');
    }catch{if(revision.current===started)setMessage('Unable to check this receipt. Try again shortly.');}
    finally{setChecking(false);}
  }
  return <div><button type="button" className="min-h-11 font-semibold underline" disabled={checking} onClick={()=>refresh()}>Check status and quote</button>
    <p role="status">{message}</p>
    {offer&&<button type="button" className="my-3 min-h-11 rounded-lg bg-emerald-800 px-4 text-white"
      disabled={checking} onClick={()=>refresh(true)}>Accept quote of ${(offer.totalCents/100).toFixed(2)} · No charge</button>}
    {canReply&&!checking&&<OrderRequestMessage requestId={id} email={email} onSaved={()=>{
      revision.current+=1;setOffer(null);
      setMessage('Note received. Check again for the latest status.');
    }}/>}</div>;
}

function ReopenReceipt(){
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function openReceiptFromLink() {
      if (window.location.hash !== '#receipt' || !details.current) return;
      details.current.open = true;
      details.current.scrollIntoView({ block: 'start' });
    }
    openReceiptFromLink();
    window.addEventListener('hashchange', openReceiptFromLink);
    return () => window.removeEventListener('hashchange', openReceiptFromLink);
  }, []);
  const [code,setCode]=useState('');
  const [email,setEmail]=useState('');
  const valid=/^[a-f0-9]{64}$/.test(code)&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  return <details id="receipt" ref={details} className="scroll-mt-36 border-y border-stone-300 px-1">
    <summary className="cursor-pointer py-3 font-semibold text-emerald-900">Already sent a request? Check your quote</summary>
    <div className="space-y-3 pb-4">
      <p className="text-sm">Use the private code from your receipt and the same email. The short order reference is for staff.</p>
      <label className="block">Private receipt code<input className={inputClass} autoComplete="off" spellCheck={false}
        value={code} onChange={e=>setCode(e.target.value.trim().toLowerCase())}/></label>
      <label className="block">Request email<input type="email" className={inputClass}
        value={email} onChange={e=>setEmail(e.target.value)}/></label>
      {valid?<ReceiptStatus key={code+email} id={'nonmarket_order_request_'+code} email={email.trim()}/>:
        <p className="text-sm">Enter all 64 characters and your email to check the status.</p>}
    </div>
  </details>;
}

function Form() {
  const query=useSearchParams();
  return <RequestForm key={query.toString()}/>;
}
function RequestForm(){
  const query=useSearchParams();
  const requested=requestProductKey(query.get('product')||'');
  const initialSlug=requested==='always-pursue-gratitude'?'apg'
    :['passion-guava-pineapple','passion-guava-pineapple-lemonade','passion-fruit-guava-pineapple-lemonade'].includes(requested)?'passion-guava-pineapple'
    :requested==='soursop-chai'||requested==='soursop-chai-sea-moss-gel'?'soursop-chai-gel'
    :requested==='herbal-vibes'?'herbal-vibe':requested;
  const {ambiguous,market,selection,displayed,carriesSize,carriesPrice}=readRequestLink(query,initialSlug);
  const [quantities,setQuantities]=useState<Record<string,number>>(
    !ambiguous&&!carriesSize&&!carriesPrice&&!market&&MENU.some(item=>item.slug===initialSlug)?{[initialSlug]:1}:{});
  const [method,setMethod]=useState<Method>(()=>initialRequestFulfillment(query.get('fulfillment')) as Method);
  const [name,setName]=useState('');
  const [email,setEmail]=useState('');
  const [phone,setPhone]=useState('');
  const [date,setDate]=useState('');
  const [address,setAddress]=useState({street:'',city:'',state:'GA',zip:''});
  const [window,setWindow]=useState('');
  const [consent,setConsent]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [result,setResult]=useState<any>(null);
  const attempt=useRef<string|null>(null);
  const [uncertain,setUncertain]=useState(false);
  const [hydrated,setHydrated]=useState(false);
  const recoveryKey='tog:pending:v1:'+initialSlug+':'+initialRequestFulfillment(query.get('fulfillment'));
  // Only the random attempt ID, standard basket and service survive a reload.
  // Never store contact information, an address, consent or a receipt here.
  useEffect(()=>{
    try{
      const pending=JSON.parse(sessionStorage.getItem(recoveryKey)||'null');
      if(pending && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(pending.id) &&
        ['pickup','delivery','shipping'].includes(pending.method) && pending.quantities &&
        Object.entries(pending.quantities).every(([key,n])=>MENU.some(item=>key===item.slug)&&
          typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=32)){
        attempt.current=pending.id;
        setQuantities(pending.quantities);
        setMethod(pending.method);
        setUncertain(true);
      }
    }catch{/* Storage can be disabled. Keep the in-memory attempt. */}
    setHydrated(true);
  },[recoveryKey]);
  function clearAttempt(){
    attempt.current=null;
    setUncertain(false);
    try{sessionStorage.removeItem(recoveryKey);}catch{/* No persisted copy. */}
  }
  const inFlight=useRef(false);
  const items=useMemo(()=>MENU.filter(item=>Number(quantities[item.slug]||0)>0)
    .map(item=>({...item,quantity:quantities[item.slug]})),[quantities]);
  const estimated=items.reduce((sum,item)=>sum+item.price*item.quantity,0);
  const emailOk=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const quantitiesValid=Object.values(quantities).every(q=>Number.isSafeInteger(q)&&q>=0&&q<=32)
    && items.reduce((sum,item)=>sum+item.quantity,0)<=96;
  const destination=validateGeorgiaDestination(address);
  const showDestinationError=Boolean(address.zip&&!destination.valid);
  const pickupAt=new Date(date+'T12:00:00Z');
  const localDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const mondayOk=Boolean(date&&date>=localDay&&pickupAt.getUTCDay()===1&&pickupAt.getTime()<=Date.now()+60*24*60*60_000);
  const ready=hydrated&&quantitiesValid&&consent&&!busy&&items.length>0&&name.trim()&&emailOk&&
    (method==='pickup'?mondayOk:
      Boolean(address.street.trim()&&address.city.trim()&&destination.valid&&(method==='shipping'||window.trim())));
  async function send(event:FormEvent) {
    event.preventDefault();
    if (!ready||inFlight.current) return;
    inFlight.current=true;setBusy(true);setError('');
    try {
      const requestId=attempt.current||crypto.randomUUID();
      attempt.current=requestId;
      try{sessionStorage.setItem(recoveryKey,JSON.stringify({id:requestId,quantities,method}));}catch{/* Retry in this tab. */}
      const response=await fetch('/api/order-requests',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          requestId,items:items.map(item=>({slug:item.slug,quantity:item.quantity,
            expectedUnitPriceCents:Math.round(item.price*100),
            ...(requestOption(item.slug)?{variationId:requestOption(item.slug)?.id,size:requestOption(item.slug)?.label}:{}),
          })),
          customer:{name,email,phone},
          fulfillmentType:method,
          pickup:method==='pickup'?{locationId:'browns-mill',date}:undefined,
          address:method!=='pickup'?address:undefined,
          deliveryTimeSlot:method==='delivery'?window:undefined,
          preorderAcknowledged:consent,confirmedFulfillment:consent,
          preorderTermsVersion:'2026-10-31',
        }),
      });
      const payload=await response.json().catch(()=>({}));
      if(response.status===422&&!uncertain)clearAttempt();
      if(!response.ok||!payload.success)throw new Error(payload.error||'We couldn’t send your order details right now. Please try again.');
      if(!/^nonmarket_order_request_[a-f0-9]{64}$/.test(payload.requestId)||payload.paymentStatus!=='not_charged'||
        !Array.isArray(payload.items)||payload.merchandiseTotalCents!==Math.round(estimated*100))
        throw new Error('We could not verify your receipt. Retry the same details or contact us.');
      clearAttempt();
      setResult(payload);
    } catch(e) {setUncertain(Boolean(attempt.current));setError(e instanceof Error&&e.name!=='TypeError'?e.message:'We couldn’t send your order details. Please try again.');}
    finally {inFlight.current=false;setBusy(false);}
  }
  if(!ambiguous && initialSlug==='soursop-chai-gel')return <main className="mx-auto max-w-xl p-8">
    <h1 className="text-2xl font-bold">Ask about Soursop Chai Gel</h1>
    <p>We’ll confirm the price, size and availability before you decide.</p>
    <Link className="inline-block py-4 underline" href="/contact?request=product-size&product=soursop-chai-gel#send-message">Ask for price and availability</Link>
  </main>;
  if(!ambiguous && !carriesSize && !carriesPrice && marketInquiryOnly(initialSlug)) {
    const params=new URLSearchParams({product:initialSlug});
    if(market)params.set('market',market);
    return <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 className="text-2xl font-bold">Check market pickup</h1>
      <p>{MARKET.find(item=>item.slug===initialSlug)?.name || 'This flavor'} uses market pickup. No delivery or other pickup has been selected.</p>
      <Link className="inline-block rounded-full bg-emerald-800 px-5 py-3 text-white" href={'/preorder?'+params.toString()}>View market options</Link>
    </main>;
  }
  if(ambiguous || market || carriesSize || carriesPrice || (requested && !MENU.some(item=>item.slug===initialSlug))) {
    const href=ambiguous?'/contact#send-message':sizeInquiryHref(initialSlug,selection,displayed,market,marketInquiryOnly(initialSlug)?null:method);
    return <main className="mx-auto max-w-xl space-y-5 p-6">
      <h1 className="text-2xl font-bold">Let’s check the details first</h1>
      <p>{ambiguous?'This link has incomplete or conflicting details. Please confirm the product, size and pickup or delivery option.':'Please confirm the size, price and availability with us.'} Your selection has not been changed or reserved.</p>
      <Link className="inline-block rounded-full bg-emerald-800 px-5 py-3 font-semibold text-white" href={href}>Ask us about availability</Link>
    </main>;
  }
  if(result){
    const reference=String(result.requestId||'').slice(-12);
    return <main className="bg-[#f8f3e8] px-4 py-10"><section aria-live="polite" className="mx-auto max-w-2xl space-y-5 border border-stone-300 bg-white p-6 sm:p-10">
      <h1 className="text-2xl font-bold text-emerald-950">We have your order details</h1>
      <p className="text-sm leading-6">Order reference: <strong>{reference}</strong>. You haven’t been charged.
      Your items and pickup or delivery time aren’t confirmed yet.</p>
      <p className="text-sm leading-6">
        Use this reference when you contact us.
        We’ll check availability and prepare a quote with the full total and pickup or delivery details.
      </p>
      {result.squareSmsHref
        ?<a href={result.squareSmsHref}
            className="inline-block rounded-full bg-emerald-800 px-6 py-3 font-semibold text-white">
            Text us about this order</a>
        :result.squareTextUsPage
        ?<a href={result.squareTextUsPage} target="_blank" rel="noopener noreferrer"
            className="inline-block rounded-full bg-emerald-800 px-6 py-3 font-semibold text-white">
            Message us about this order</a>
        :<p className="rounded-lg bg-amber-50 p-4 text-sm leading-6">
            Texting isn’t available on this page right now.
            We have your order details. Send a note below or <Link href="/text-us"
            className="font-semibold underline">contact our team</Link>.
            You haven’t been charged.
          </p>}
      <ul className="space-y-1 text-sm">{result.items?.map((item:{slug:string;name:string;size?:string;quantity:number;unitPriceCents:number})=>
        <li key={item.slug}>{item.quantity} × {item.name}{item.size && item.size!=='Regular'?' · '+item.size:''} · ${(item.unitPriceCents/100).toFixed(2)} each</li>)}</ul>
      <p>Items subtotal: ${(result.merchandiseTotalCents/100).toFixed(2)} before tax or fees.</p>
      <Link href="/weekly-menu" className="block font-semibold underline">Check the current menu for another request</Link>
      <ReceiptStatus confirmed id={result.requestId} email={email}/>
      <details className="rounded-lg bg-emerald-50 px-4">
        <summary className="cursor-pointer py-3 font-semibold">Save your private receipt code</summary>
        <p className="text-sm">Keep this code private. To return later, open Check a request from the home page. Enter this code and your email.</p>
        <label className="block py-3">Private receipt code<textarea readOnly rows={3} className={inputClass+' font-mono text-sm'}
          onFocus={event=>event.target.select()} value={String(result.requestId).slice(-64)}/></label>
      </details>
      <button type="button" onClick={()=>navigator.clipboard?.writeText(reference)}
        className="text-sm font-semibold text-emerald-800 underline">Copy order reference</button>
    </section></main>;
  }
  return <main className="min-h-screen bg-[#f8f3e8] px-4 py-8 text-[#222d23] sm:px-8 sm:py-14">
    <div className="mx-auto max-w-5xl">
      <header className="mb-6 max-w-2xl">
        <Link href="/catalog" className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">Back to the menu</Link>
        <h1 className="font-serif text-5xl font-normal leading-none tracking-tight sm:text-6xl">Your request</h1>
        <p className="mt-4 text-base leading-7">
          Choose your flavors and tell us how you’d like to get them. We’ll confirm availability and your total. There’s no charge to send a request.
        </p>
      </header>
      {hydrated&&<ReopenReceipt/>}
    </div>
    <form onSubmit={send} className="mx-auto mt-7 max-w-5xl space-y-5">
      {uncertain&&<aside role="status" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
        <strong>We couldn’t confirm the last request.</strong>
        <p>Use the same email and details to retry safely. If you changed anything, check with us first. Starting over won’t cancel a saved request.</p>
        <Link className="mr-4 inline-block py-3 font-semibold underline" href="/contact#send-message">Contact us</Link>
        <button type="button" disabled={busy} className="py-3 font-semibold underline" onClick={()=>{clearAttempt();setConsent(false);setError('');}}>Start a separate request</button>
      </aside>}
      {MARKET.length>0&&<details className="rounded-xl border border-emerald-200 bg-white p-4">
        <summary className="cursor-pointer font-semibold text-emerald-900">Looking for a market lemonade?</summary>
        <p className="my-2 text-sm">{SERENBE_PICKUP} Check availability before planning your pickup.</p>
        <ul className="flex flex-wrap gap-x-4 gap-y-2">{MARKET.map(item=><li key={item.slug}>
          <Link className="block py-2 text-sm underline" href={'/preorder?product='+encodeURIComponent(item.slug)}>{item.name}</Link>
        </li>)}</ul>
      </details>}
      <div className="grid min-w-0 gap-6 md:grid-cols-2 md:items-start">
      <div className="min-w-0 space-y-3">
      <p className="text-sm">Need another size? <Link className="font-semibold underline" href={sizeInquiryHref(items.length===1?items[0].slug:requested,null,null,null,method)}>Ask about sizes and pricing</Link>.</p>
      <fieldset disabled={busy} className="min-w-0 border border-stone-300 bg-white p-4 sm:p-5">
        <legend className="px-1 text-lg font-bold">Choose your flavors</legend>
        <div className="space-y-4">
          {MENU.map(item=><label key={item.slug} className="flex items-center justify-between gap-4 border-b border-stone-100 pb-3">
            <span className="text-sm"><strong>{item.name}</strong><span className="block text-stone-600">${item.price.toFixed(2)} each, before any fees</span></span>
            <input aria-label={`Quantity of ${item.name}`} type="number" inputMode="numeric"
              min={0} max={32} step={1} value={quantities[item.slug]||0}
              onChange={e=>{const value=Number(e.currentTarget.value);setQuantities(q=>({...q,[item.slug]:value}));}}
              className="min-h-11 w-16 shrink-0 rounded-md border border-stone-400 px-2 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#234333]" />
          </label>)}
        </div>
        {!quantitiesValid?<p role="alert" className="mt-3 text-sm text-red-800">Enter whole quantities from 0 to 32 per item, up to 96 in total.</p>:<p role="status" aria-live="polite" className="mt-3 text-sm font-semibold">Items subtotal: ${estimated.toFixed(2)} (before tax or delivery fees)</p>}
      </fieldset>
      </div>
      <div className="min-w-0 space-y-5">
      <fieldset disabled={busy} className="min-w-0 border border-stone-300 bg-white p-4 sm:p-5">
        <legend className="px-1 text-lg font-bold">Your details</legend>
        <div className="space-y-3">
          <label className="block text-sm font-semibold">Name<input required autoComplete="name" value={name} onChange={e=>setName(e.target.value)} className={inputClass}/></label>
          <label className="block text-sm font-semibold">Email<input required type="email" autoComplete="email" aria-invalid={Boolean(email&&!emailOk)} aria-describedby={email&&!emailOk?'email-hint':undefined} value={email} onChange={e=>setEmail(e.target.value)} className={inputClass}/></label>
          {email&&!emailOk&&<p id="email-hint" className="text-sm text-amber-900">Enter a complete email address so we can reply.</p>}
          <label className="block text-sm font-semibold">Phone (optional)<input type="tel" autoComplete="tel" value={phone} onChange={e=>setPhone(e.target.value)} className={inputClass}/></label>
        </div>
      </fieldset>
      <fieldset disabled={busy} className="min-w-0 border border-stone-300 bg-white p-4 sm:p-5">
        <legend className="px-1 text-lg font-bold">Pickup or delivery?</legend>
        <select aria-label="Requested service" value={method} onChange={e=>{setMethod(e.target.value as Method);}} className={inputClass}>
          <option value="pickup">Ask about Browns Mill pickup — Monday, 12–5 PM</option>
          <option value="delivery">Ask about local delivery in Georgia</option>
          <option value="shipping">Ask about shipping within Georgia</option>
        </select>
        {method==='pickup'
          ?<label className="mt-4 block text-sm font-semibold">Requested Monday date
              <input type="date" required aria-invalid={Boolean(date&&!mondayOk)} value={date} onChange={e=>setDate(e.target.value)} className={inputClass}/>
              {date&&!mondayOk&&<span role="alert" className="mt-1 block text-sm text-amber-900">Choose an upcoming Monday within the next 60 days.</span>}
              <span className="mt-1 block text-xs font-normal text-stone-600">We’ll confirm the exact time and meeting spot with you.</span>
            </label>
          :<div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="sm:col-span-2 text-sm font-semibold">Street address<input required className={inputClass} value={address.street} onChange={e=>setAddress(a=>({...a,street:e.target.value}))}/></label>
              <label className="text-sm font-semibold">City<input required className={inputClass} value={address.city} onChange={e=>setAddress(a=>({...a,city:e.target.value}))}/></label>
              <label className="text-sm font-semibold">State<input required className={inputClass} aria-invalid={showDestinationError} aria-describedby={showDestinationError?'destination-error':undefined} value={address.state} onChange={e=>setAddress(a=>({...a,state:e.target.value}))}/></label>
              <label className="text-sm font-semibold">ZIP code<input required className={inputClass} aria-invalid={showDestinationError} aria-describedby={showDestinationError?'destination-error':undefined} value={address.zip} onChange={e=>setAddress(a=>({...a,zip:e.target.value}))}/></label>
              {showDestinationError&&<p id="destination-error" role="status" className="text-sm text-amber-900 sm:col-span-2">{destination.message}</p>}
              {method==='delivery'&&<label className="text-sm font-semibold">Requested delivery window<input required className={inputClass} placeholder="e.g., Monday afternoon" value={window} onChange={e=>setWindow(e.target.value)}/></label>}
              <p className="text-xs text-stone-600 sm:col-span-2">We’ll check delivery or shipping availability and confirm any fees before you pay.</p>
            </div>}
      </fieldset>
      <label className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
        <input type="checkbox" disabled={busy} checked={consent} onChange={e=>setConsent(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 scroll-my-40"/>
        <span><strong>I understand my order isn’t confirmed yet.</strong>
        {' '}I’m sharing what I’d like and how I want to get it. This request places no hold and takes no payment.</span>
      </label>
      {error&&<p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-950">{error}{' '}<Link className="underline" href="/contact#send-message">Contact us</Link></p>}
      <button type="submit" disabled={!ready}
        className="min-h-14 w-full scroll-my-40 rounded-xl bg-emerald-800 px-6 py-3 text-base font-bold text-white disabled:opacity-50">
        {busy?'Saving your request…':'Send my order details — no charge'}
      </button>
      </div>
      </div>
    </form>
  </main>;
}

function RequestByLink(){
  const query=useSearchParams();
  return <Form key={query.toString()}/>;
}

export default function OrderRequestPage() {
  return <Suspense fallback={<main className="p-8 text-center">Loading order request…</main>}><RequestByLink/></Suspense>;
}
