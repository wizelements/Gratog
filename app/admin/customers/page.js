'use client';

import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/admin-fetch';
import { Button } from '@/components/ui/button';

export default function CustomersPage() {
  const [query, setQuery] = useState({ page: 1, hasOrders: '' });
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    async function readPage() {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({ page: String(query.page), limit: '25' });
      if (query.hasOrders) params.set('hasOrders', query.hasOrders);
      try {
        const response = await adminFetch('/api/admin/customers?' + params, {
          cache: 'no-store', signal: controller.signal,
        });
        if (!current) return;
        if ([401,403].includes(response.status)) {
          setSnapshot(null);
          setError('Sign in with customer access to view this list.');
          return;
        }
        const body = await response.json();
        if (!response.ok || !body.success || !Array.isArray(body.customers) ||
            body.pagination?.page !== query.page || !Number.isSafeInteger(body.pagination.total) ||
            !Number.isSafeInteger(body.pagination.pages) || !Number.isSafeInteger(body.stats?.totalCustomers)) {
          throw new Error('Invalid customer page');
        }
        if (current) setSnapshot({ ...body, query });
      } catch {
        if (current) setError('Could not refresh customer records. Try again.');
      } finally {
        if (current) setLoading(false);
      }
    }
    readPage();
    return () => { current = false; controller.abort(); };
  }, [query]);

  const [search, setSearch] = useState('');
  const visible = snapshot?.customers.filter(row =>
    [row.name, row.email].some(value => String(value ?? '').toLowerCase().includes(search.trim().toLowerCase()))
  ) ?? [];
  const pagination = snapshot?.pagination;
  return <main className="mx-auto max-w-5xl space-y-5 p-4">
    <h1 className="text-3xl font-semibold">Customers</h1>
    <p>Customer records are separate from membership and newsletter consent.</p>
    <div className="flex flex-wrap items-center gap-3">
      <label>Order history <select className="rounded border p-2" value={query.hasOrders}
        onChange={event => { setSearch(''); setQuery({page:1, hasOrders:event.target.value}); }}>
        <option value="">All customers</option><option value="true">With orders</option><option value="false">Without orders</option>
      </select></label>
      <input type="search" className="w-full rounded border p-3 sm:w-72" value={search}
        placeholder="Search this page" aria-label="Search this page by name or masked email"
        onChange={event=>setSearch(event.target.value)} />
      <Button disabled={loading} onClick={()=>setQuery({...query})}>Refresh</Button>
    </div>
    {loading && <p role="status">Loading customers…</p>}
    {error && <p role="alert" className="rounded bg-amber-50 p-4 text-amber-950">{error}</p>}
    {snapshot && <section aria-label="Customer records" className="space-y-4">
      {snapshot.query !== query && <p>Showing the previous results until the new list loads.</p>}
      <p role="status">Total customers: {snapshot.stats.totalCustomers} · Matching order history: {pagination.total}</p>
      <ul className="divide-y rounded-xl border bg-white">
        {visible.map((row,i)=><li key={row._id || row.id || i} className="flex flex-wrap justify-between gap-3 p-4">
          <div className="min-w-0 break-words"><strong>{row.name || 'Name unavailable'}</strong><div>{row.email || 'Email unavailable'}</div></div>
          <span>{Number.isSafeInteger(row.orderCount) ? row.orderCount + ' orders' : 'Order count unavailable'}</span>
        </li>)}
      </ul>
      {!visible.length && <p>{pagination.total ? 'No matches on this page.' : 'No customer records match this filter.'}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={loading || pagination.page <= 1} onClick={()=>{setSearch('');setQuery({...snapshot.query,page:pagination.page-1});}}>Previous</Button>
        <span>Page {pagination.page} of {Math.max(1,pagination.pages)}</span>
        <Button disabled={loading || pagination.page >= pagination.pages} onClick={()=>{setSearch('');setQuery({...snapshot.query,page:pagination.page+1});}}>Next</Button>
      </div>
    </section>}
  </main>;
}
