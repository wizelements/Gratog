'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';

export default function GratitudeBoxPage(){
  const [interactive,setInteractive]=useState(false);
  useEffect(()=>setInteractive(true),[]);
  const [state,setState]=useState<'idle'|'busy'|'saved'|'error'>('idle');
  async function join(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(state==='busy')return;
    const fields=new FormData(event.currentTarget);
    setState('busy');
    try{
      const response=await fetch('/api/subscriptions/gratitude-box',{
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({email:fields.get('email'),preference:fields.get('preference'),
          waitlistConsent:fields.has('consent')}),
      });
      const result=await response.json();
      if(!response.ok||!result.success||result.status!=='waitlist'||result.billingStatus!=='not_enrolled')
        throw new Error('Unconfirmed');
      setState('saved');
    }catch{setState('error');}
  }
  return <main className="bg-[#f7f5eb] px-5 py-12 text-emerald-950">
    <div className="mx-auto grid max-w-5xl items-center gap-8 md:grid-cols-2">
      <div>
        <p className="text-sm font-semibold uppercase tracking-widest">Taste of Gratitude</p>
        <h1 className="my-5 font-serif text-5xl leading-tight">Gratitude Box waitlist</h1>
        <p className="max-w-md text-lg">Help shape a future box of drinks, gels and shots. We’ll email you when there’s a box to consider.</p>
        <p className="my-5 font-semibold">No reservation, charge or subscription.</p>
        <Link href="/weekly-menu" className="inline-flex min-h-11 items-center underline">Browse the weekly menu</Link>
      </div>
      <div className="rounded-3xl bg-white p-6 shadow-sm sm:p-9">
        {state==='saved'?<p role="status">You’re on the waitlist. Nothing has been reserved or charged.</p>:
          <form method="post" onSubmit={join}>
            <fieldset disabled={!interactive||state==='busy'} className="space-y-5">
              <label className="block">What would you like to try?
                <select name="preference" className="mt-2 block min-h-12 w-full rounded-lg border p-3">
                  <option value="mixed">A little of everything</option><option value="drinks">Drinks</option>
                  <option value="gels">Gels</option><option value="shots">Shots</option>
                </select>
              </label>
              <label className="block">Email for availability
                <input className="mt-2 block min-h-12 w-full rounded-lg border p-3" name="email" type="email" autoComplete="email" maxLength={254} required />
              </label>
              <label className="flex min-h-11 items-start gap-3">
                <input name="consent" type="checkbox" required className="mt-1 h-5 w-5 shrink-0" />
                Email me about Gratitude Box availability only.
              </label>
              <button className="min-h-12 w-full rounded-full bg-emerald-950 px-4 text-white" type="submit">{state==='busy'?'Saving…':'Join the waitlist'}</button>
            </fieldset>
            {state==='error'&&<p role="alert" className="mt-3 text-red-800">We couldn’t confirm your place. Check your details and try again.</p>}
          </form>}
      </div>
    </div>
  </main>;
}
