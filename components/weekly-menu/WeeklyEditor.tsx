'use client';

import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/admin-fetch';
import type { weeklyEditor } from '@/lib/menus/weekly-publish';
import type { Pick } from '@/lib/menus/weekly-policy';
import ProductVisual from '@/components/ProductVisual';

type Editor = Awaited<ReturnType<typeof weeklyEditor>>;
const url = '/api/admin/menus/weekly';
const button = 'min-h-11 rounded-full border border-emerald-900/30 px-4 font-medium focus-visible:outline-2 disabled:opacity-50';

export default function WeeklyEditor() {
  const [data, setData] = useState<Editor>();
  const [start, setStart] = useState('');
  const [draft, setDraft] = useState<Pick[]>([]);
  const [preview, setPreview] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  function edit(items: Pick[]) {
    setPreview('');
    setConfirmed(false);
    setDraft(items);
    setMessage('');
  }

  function select(editor: Editor, week: string) {
    setStart(week);
    edit(editor.weeks.find(w => w.start === week)?.items ?? []);
  }

  async function reload(preferred?: string, notice = '') {
    setBusy(true);
    try {
      const result = await adminFetch<Editor>(url, { cache: 'no-store' });
      if (!result.success || !result.data) {
        setMessage(result.error || 'Unable to load the weekly menu.');
        return;
      }
      const editor = result.data;
      setData(editor);
      select(editor, editor.options.find(w => w.start === preferred)?.start ?? editor.options[0].start);
      setMessage(notice);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void reload(); }, []);

  async function publish() {
    if (!data || !preview || !confirmed || busy) return;
    setBusy(true);
    try {
      const result = await adminFetch<{ revision: number }>(url, {
        method: 'POST',
        body: JSON.stringify({ start, items: draft, revision: data.revision, requestId: preview, confirmed }),
      });
      if (!result.success || !result.data) {
        setMessage(result.error || 'Publication unconfirmed. Retry or reload to verify.');
        return;
      }
      await reload(start, 'Saved revision ' + result.data.revision + '. Showing the latest revision.');
    } finally {
      setBusy(false);
    }
  }

  function earlier(index: number) {
    const items = [...draft];
    const [item] = items.splice(index, 1);
    items.splice(index - 1, 0, item);
    edit(items);
  }

  return <section aria-label="Weekly storefront" className="space-y-4 rounded-2xl bg-[#f5f5ed] p-4 text-emerald-950 sm:p-6">
    <h2 className="text-2xl font-semibold">Weekly storefront</h2>
    <p>Choose from verified, single-size items. Prices and stock come from the catalog. Removing a rotating item will also close its checkout until it returns.</p>
    <p role="status" className="font-medium">{message}</p>
    <button className={button} disabled={busy} onClick={() => reload(start)}>Reload published version</button>
    {data && <fieldset className="min-w-0 space-y-4" disabled={busy}>
      <label className="block">Atlanta week · revision {data.revision}
        <select className="mt-1 block min-h-11 w-full rounded-xl border p-2" value={start}
          onChange={event => select(data, event.target.value)}>
          {data.options.map(week => <option key={week.start} value={week.start}>{week.label}</option>)}
        </select>
      </label>
      <h3 className="font-semibold">{preview ? 'Preview' : 'Selection'}</h3>
      {!draft.length && <p>Publishing an empty list will close this week’s rotating menu.</p>}
      <ol className="space-y-2">
        {draft.map((item, index) => <li key={item.id} className="rounded-xl bg-white p-3">
          <div className="flex items-center gap-3">
            <div className="relative h-20 w-16 shrink-0 overflow-hidden rounded-lg"><ProductVisual product={item} /></div>
            <div className="min-w-0 break-words"><strong>{item.name}</strong> · ${(item.priceCents / 100).toFixed(2)}
              <p className="break-all text-xs">Variation {item.variationId}</p>
            </div>
          </div>
          {!preview && <div className="mt-2 flex flex-wrap gap-2">
            {index > 0 && <button className={button} aria-label={'Move up ' + item.name} onClick={() => earlier(index)}>Move up</button>}
            <button className={button} aria-label={'Remove ' + item.name} onClick={() => edit(draft.filter(p => p.id !== item.id))}>Remove</button>
          </div>}
        </li>)}
      </ol>
      {!preview ? <>
        {!data.eligible.length && <p>No eligible records. Check catalog identity, location, price, photo and current counts.</p>}
        <div className="flex flex-wrap gap-2">{data.eligible.filter(p => !draft.some(d => d.id === p.id)).map(p =>
          <button key={p.id} className={button} onClick={() => edit([...draft, p])}>Add {p.name}</button>)}</div>
        <button className={button} onClick={() => setPreview(crypto.randomUUID())}>Preview selection</button>
      </> : <>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="h-5 w-5 shrink-0" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          I verified this week’s lineup, recipes, photos, prices and availability.
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={button} onClick={() => edit(draft)}>Back to editing</button>
          <button className={button + ' bg-emerald-950 text-white'} disabled={!confirmed} onClick={publish}>Publish selection</button>
        </div>
      </>}
      <details><summary className="cursor-pointer py-3 font-semibold">Publication history · latest 30</summary>
        {data.history.map(event => <div className="space-y-2 border-t py-3" key={event.revision}>
          <p className="break-words">Revision {event.revision} · {new Date(event.at).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET · {event.actor}</p>
          <p>Week of {event.start.slice(0, 10)} · {event.items.map(item => item.name).join(', ') || 'Empty'}</p>
          <button className={button} onClick={() => edit(event.items)}>Load {event.revision} into selected week</button>
        </div>)}
      </details>
    </fieldset>}
  </section>;
}
