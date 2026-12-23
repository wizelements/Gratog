'use client';

import { useCallback, useEffect, useState } from 'react';

export default function WaitlistPage(){
  const [list,setList]=useState(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const load=useCallback(async page=>{
    setBusy(true);
    setError('');
    try{
      const response=await fetch('/api/admin/preorder-waitlist?list=box&page='+page,{cache:'no-store'});
      if([401,403].includes(response.status)){
        setList(null);
        setError('Sign in with customer viewing access.');
        return;
      }
      const data=await response.json();
      if(!response.ok||!data.success||!Array.isArray(data.entries))throw new Error();
      setList({...data,page});
    }catch{setError('The list could not be refreshed. Previous results may be out of date.');}
    finally{setBusy(false);}
  },[]);
  useEffect(()=>{void load(1)},[load]);
  return <main className="mx-auto max-w-4xl space-y-5 px-4 py-8">
    <h1 className="text-3xl font-bold">Gratitude Box waitlist</h1>
    <p>Only people who requested a box availability email through the new form appear here. This permission covers box availability only.</p>
    <button disabled={busy} className="min-h-11 underline" onClick={()=>load(list?.page||1)}>Refresh</button>
    {busy&&<p role="status">Loading…</p>}
    {error&&<p role="alert">{error}</p>}
    {list&&<>
      {!list.entries.length&&!error&&<p>No entries on this page.</p>}
      <ul>{list.entries.map(entry=><li className="border-b py-4 break-words" key={entry.email}>
        {entry.email} · {entry.preference} · Permission recorded {new Date(entry.consentAt).toLocaleString()}
      </li>)}</ul>
      <div className="flex items-center gap-4">
        <button disabled={busy||list.page===1} onClick={()=>load(list.page-1)} className="min-h-11 disabled:opacity-50">Previous</button>
        Page {list.page}
        <button disabled={busy||!list.more} onClick={()=>load(list.page+1)} className="min-h-11 disabled:opacity-50">Next</button>
      </div>
    </>}
  </main>;
}
