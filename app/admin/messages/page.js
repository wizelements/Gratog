'use client';
import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/admin-fetch';

export default function MessagesPage() {
  const [state, setState] = useState({ loading: true, messages: [], error: '' });
  const [cursor, setCursor] = useState(null);
  useEffect(() => {
    let active = true;
    setState(current => ({ ...current, loading: true, error: '' }));
    const query = cursor ? `?beforeAt=${encodeURIComponent(cursor.at)}&beforeId=${encodeURIComponent(cursor.id)}` : '';
    adminFetch(`/api/admin/contact-messages${query}`, { cache: 'no-store' }).then(async response => {
      const data = await response.json();
      if (!response.ok || !data.success) throw Error(data.error || 'Could not load messages.');
      if (active) setState({ loading: false, messages: data.messages, error: '' });
    }).catch(error => { if (active) setState({ loading: false, messages: [], error: error.message }); });
    return () => { active = false; };
  }, [cursor]);
  return <main className="mx-auto max-w-4xl space-y-5 p-6">
    <h1 className="text-2xl font-bold">Customer messages</h1>
    <p className="text-sm">This inbox shows messages saved through this version of the contact form. Older messages are not included.</p>
    {state.loading && <p>Loading messages…</p>}
    {state.error && <p role="alert">{state.error}</p>}
    {!state.loading && !state.error && state.messages.length === 0 && <p>No messages on this page.</p>}
    {state.messages.map(message => <article key={message.id} className="rounded-xl border bg-white p-5">
      <h2 className="font-semibold">{message.subject || 'Customer inquiry'}</h2>
      <p className="text-sm">{message.name} · <a className="underline" href={`mailto:${encodeURIComponent(message.email)}`}>{message.email}</a></p>
      <p className="mt-3 whitespace-pre-wrap">{message.message}</p>
      <p className="mt-2 text-xs text-stone-600">Email notice: {message.notification_status === 'accepted' ? 'accepted by provider; delivery not confirmed' : 'not confirmed'}</p>
      <p className="mt-3 text-xs text-stone-600">{new Date(Number(message.created_at)).toLocaleString()}</p>
    </article>)}
    {!state.loading && !state.error && <div className="flex gap-4">
      {cursor && <button type="button" className="underline" onClick={() => setCursor(null)}>Most recent messages</button>}
      {state.messages.length === 100 && <button type="button" className="underline" onClick={() => {
        const last = state.messages[state.messages.length - 1];
        setCursor({ at: last.created_at, id: last.id });
      }}>Older messages</button>}
    </div>}
  </main>;
}
