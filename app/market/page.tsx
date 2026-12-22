import Link from 'next/link';
import { getActiveMarketPickups } from '@/data/markets';
import { marketContactHref } from '@/lib/request-handoff.mjs';

export const metadata = {
  title: 'Market Menus | Taste of Gratitude',
  description: 'Browse market favorites and ask about our next visit, location and availability.',
};

export default function MarketLandingPage() {
  const markets = getActiveMarketPickups();
  return (
    <main className="min-h-screen bg-[#faf8f2] text-stone-950">
      <header className="bg-emerald-950 px-5 py-12 text-white">
        <div className="mx-auto max-w-4xl">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-200">Taste of Gratitude</p>
          <h1 className="mt-3 text-3xl font-bold sm:text-4xl">Explore our market menu</h1>
          <p className="mt-3 max-w-xl text-sm leading-6 text-emerald-100">
            Browse lemonades, juices, sea moss and prepared drinks. Before you travel, ask our team to confirm the date, location and what’s available.
          </p>
        </div>
      </header>
      <section className="mx-auto max-w-4xl px-5 py-8" aria-label="Market menus">
        <div className="grid gap-4 md:grid-cols-2">
          {markets.map(market => (
            <article key={market.id} className="rounded-2xl border border-stone-200 bg-white p-6">
              <h2 className="text-xl font-bold">{market.name}</h2>
              <Link href={`/m/${encodeURIComponent(market.id)}`}
                className="mt-5 inline-block rounded-full bg-emerald-800 px-5 py-3 text-sm font-semibold text-white">
                Browse the {market.shortName} menu
              </Link>
              <Link href={marketContactHref('', market.id)}
                className="mt-3 block py-2 text-sm font-semibold text-emerald-800 underline underline-offset-4">
                Ask about visiting {market.shortName}
              </Link>
            </article>
          ))}
        </div>
        <p className="mt-8 text-sm text-stone-600">
          The menu is for browsing. Sending a question doesn’t reserve items or confirm pickup.
        </p>
      </section>
    </main>
  );
}
