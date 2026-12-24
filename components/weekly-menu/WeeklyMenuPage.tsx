'use client';

import { SERENBE_PICKUP } from '@/data/serenbe-pickup';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { publishedSelection } from '@/lib/menus/public-selection';
import type { AdminMenu } from '@/lib/menus/types';
import { formatWeekRange } from '@/lib/menus/week-utils';
import { marketContactHref, sizeInquiryHref } from '@/lib/request-handoff.mjs';
import {
  ArrowRight,
  CheckCircle,
  Clock,
  Mail,
  MapPin,
  Package,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import RetentionForm from '@/components/RetentionForm';
import ProductVisual from '@/components/ProductVisual';
import { Button } from '@/components/ui/button';
import { track } from '@/utils/analytics';

interface MarketOption {
  id: string;
  name: string;
  shortName?: string;
}

interface WeeklyProduct {
  id: string;
  slug?: string;
  name: string;
  category?: string;
  soldOut?: boolean;
  weeklyStatus?: string;
  inventoryStatus?: string;
  emoji?: string;
  price: number;
  image?: string;
  shortDescription?: string;
}

interface WeeklyMenuPageProps {
  markets: MarketOption[];
  weeklyProducts: WeeklyProduct[];
}

export default function WeeklyMenuPage({ markets: allMarkets, weeklyProducts: favorites }: WeeklyMenuPageProps) {
  const [menu, setMenu] = useState<AdminMenu | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/menus/current', { cache: 'no-store', signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (data?.success && data.menu && !controller.signal.aborted) setMenu(data.menu);
      }).catch(() => { /* The inquiry path remains available. */ });
    return () => controller.abort();
  }, []);
  const selection = menu ? publishedSelection([menu], favorites, allMarkets) : null;
  const marketId = selection?.menu.marketId;
  const markets = marketId ? allMarkets.filter(m => m.id === marketId) : allMarkets;
  const market = markets.length === 1 ? markets[0].id : undefined;
  const weeklyProducts = selection?.products ?? favorites.slice(0, 9);
  const marketOptions: Array<{ id: string; name: string }> = markets.map((m) => ({ id: m.id, name: m.shortName || m.name }));

  return (
    <main className="min-h-screen bg-[#fbfaf5] text-stone-950">
      <section className="overflow-hidden border-b border-emerald-900/10 bg-gradient-to-br from-emerald-950 via-emerald-900 to-stone-950 text-white">
        <div className="container grid gap-10 py-12 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:py-20">
          <div>
            <p className="mb-5 inline-flex rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-bold uppercase tracking-[0.18em] text-emerald-50">
              Weekly menu{selection ? ' • ' + formatWeekRange(selection.menu.weekStart, selection.menu.weekEnd) : ''}
            </p>
            <h1 className="max-w-4xl text-balance text-4xl font-semibold leading-[1.02] tracking-tight sm:text-5xl lg:text-6xl">
              {selection ? 'This week’s market menu' : 'Ask about this week’s flavors'}
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-8 text-emerald-50/90 sm:text-xl">
              We’ll confirm availability, price and pickup details. Sending a question won’t reserve a bottle or charge you.
            </p>
            <div className="mt-8 grid gap-3 sm:flex sm:flex-wrap">
              <Button asChild className="h-14 rounded-full bg-white px-8 text-base font-bold text-emerald-950 hover:bg-emerald-50">
                <Link href={marketContactHref(undefined, market)} onClick={() => track('weeklymenu_preorder_click', { source: 'weeklymenu_hero', action: 'availability_inquiry' })}>
                  <ShoppingBag className="mr-2 h-5 w-5" aria-hidden="true" />
                  Ask about availability
                </Link>
              </Button>
              <Button asChild variant="outline" className="h-14 rounded-full border-white/30 bg-transparent px-8 text-base font-bold text-white hover:bg-white/10 hover:text-white">
                <Link href="/order-request">Request pickup or delivery</Link>
              </Button>
            </div>
            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              {[
                { label: 'Menu updates', value: 'Weekly' },
                { label: 'Order area', value: 'Georgia only' },
                { label: 'Batch style', value: 'Small-batch' },
              ].map((stat) => (
                <div key={stat.label} className="rounded-2xl border border-white/15 bg-white/10 p-4">
                  <p className="text-xs uppercase tracking-[0.16em] text-emerald-100">{stat.label}</p>
                  <p className="mt-1 font-semibold text-white">{stat.value}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[2rem] border border-white/20 bg-white/95 p-5 text-stone-950 shadow-2xl shadow-emerald-950/40">
            <div className="rounded-[1.5rem] bg-emerald-50 p-4">
              <Mail className="h-6 w-6 text-emerald-700" aria-hidden="true" />
              <h2 className="mt-3 text-2xl font-semibold text-stone-950">Weekly menu email</h2>
              <p className="mt-2 text-sm leading-6 text-stone-600">
                Sign up for the next menu and market updates.
              </p>
              <div className="mt-5">
                <RetentionForm
                  intent="weekly_menu_email"
                  source="weekly_menu_landing"
                  title="Email me the menu"
                  description=""
                  cta="Email me the menu"
                  collectEmail
                  collectPhone={false}
                  collectMarket
                  marketOptions={marketOptions}
                  compact
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="py-14">
        <div className="container">
          <div className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">{selection ? 'Weekly selection' : 'Explore the catalog'}</p>
              <h2 className="mt-2 text-3xl font-semibold text-stone-950 sm:text-4xl">{selection ? selection.menu.title : 'Market favorites'}</h2>
              <p className="mt-4 max-w-2xl text-base leading-7 text-stone-600">
                {selection ? 'Ask us to confirm your flavor and pickup options.' : 'This week’s selection is being confirmed. These favorites may vary by market.'}
                {' '}<Link href="/catalog" className="font-semibold underline">Browse the full catalog</Link>
              </p>
            </div>
          </div>
          <aside aria-label="Ingredient note" className="mb-8 max-w-3xl rounded-2xl border border-emerald-900/10 bg-white px-5 py-4 text-sm leading-6 text-stone-700">
            <p className="font-semibold text-stone-950">A note on ingredients</p>
            <p className="mt-1">Many of our drinks may include lemon, ginger, sea moss, and agave. Ingredients vary by flavor. Please <Link href="/contact" className="font-semibold text-emerald-800 underline underline-offset-2">contact us</Link> with ingredient questions before ordering.</p>
          </aside>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {weeklyProducts.map((product, index) => (
              <article
                key={product.id}
                className="group flex h-full flex-col overflow-hidden rounded-[1.5rem] border border-emerald-900/10 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg"
              >
                <Link href={`/product/${product.slug || product.id}`} className="block">
                  <div className="relative aspect-[4/3] overflow-hidden bg-stone-100">
                    <ProductVisual
                      product={product}
                      priority={index < 3}
                      sizes="(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 31vw"
                    />
                  </div>
                </Link>
                <div className="flex flex-1 flex-col p-5">
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">{product.category || 'Favorite'}</p>
                  <h3 className="mt-1 text-xl font-semibold text-stone-950">{product.name}</h3>
                  <p className="mt-2 text-sm leading-6 text-stone-600">{product.shortDescription}</p>
                  <div className="mt-auto flex items-center justify-between pt-5">
                    <span className="text-lg font-bold text-emerald-800">${product.price.toFixed(2)}</span>
                     {product.soldOut || product.weeklyStatus === 'sold_out' || product.inventoryStatus === 'sold_out' ?
                      <span className="font-semibold text-stone-600">Sold out</span> :
                    <Button asChild variant="outline" size="sm" className="rounded-full border-emerald-200 text-emerald-800 hover:bg-emerald-50">
                      <Link href={sizeInquiryHref(product.slug || product.id, undefined, Math.round(product.price * 100), market, undefined)}
                        aria-label={`Ask about ${product.name}`}>Ask about it</Link>
                    </Button>}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="border-y border-emerald-900/10 bg-white py-14">
        <div className="container">
          <div className="mb-8 text-center">
            <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">How it works</p>
            <h2 className="mt-2 text-3xl font-semibold text-stone-950 sm:text-4xl">Planning a market pickup</h2>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {[
              { icon: Mail, title: 'Choose a flavor', text: 'Tell us what you’d like and which market you plan to visit.' },
              { icon: ShoppingBag, title: 'Check availability', text: 'We’ll check the batch, size and price with you.' },
              { icon: Package, title: 'Confirm pickup', text: 'Wait for confirmation before making a trip.' },
            ].map(({ icon: Icon, title, text }, index) => (
              <div key={title} className="rounded-[1.5rem] border border-stone-200 bg-[#fbfaf5] p-5">
                <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-emerald-700 text-white">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Step {index + 1}</p>
                <h3 className="mt-2 text-lg font-semibold text-stone-950">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-stone-600">{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="py-14">
        <div className="container grid gap-10 lg:grid-cols-2">
          <div className="rounded-[2rem] border border-emerald-900/10 bg-emerald-950 p-6 text-white shadow-xl shadow-emerald-950/15 sm:p-8">
            <Sparkles className="h-8 w-8 text-emerald-200" aria-hidden="true" />
            <h2 className="mt-4 text-3xl font-semibold tracking-tight">Join the Gratitude Box waitlist.</h2>
            <p className="mt-3 text-emerald-50/90">
              A reserved weekly box of gels, drinks, and shots at your chosen market. Join the pilot waitlist to be first in line when the program opens.
            </p>
            <Button asChild className="mt-6 h-12 rounded-full bg-white px-6 text-emerald-950 hover:bg-emerald-50">
              <Link href="/subscriptions/gratitude-box">
                See the Gratitude Box <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
          <div className="rounded-[2rem] border border-emerald-900/10 bg-white p-6 shadow-sm sm:p-8">
            <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Market pickup</p>
            <h2 className="mt-2 text-2xl font-semibold text-stone-950">Ask about market pickup.</h2>
            {markets.some(market => market.id === 'serenbe') && (
              <p className="mt-3 text-sm leading-relaxed text-stone-700">{SERENBE_PICKUP}</p>
            )}
            <div className="mt-5 grid gap-3">
              {markets.map((market) => (
                <div key={market.id} className="flex items-center justify-between rounded-2xl border border-stone-100 bg-stone-50 p-4">
                  <div>
                    <p className="font-semibold text-stone-950">{market.name}</p>
                    <p className="text-sm text-stone-600">
                      <Clock className="mr-1 inline h-4 w-4 text-emerald-700" aria-hidden="true" />
                      Confirm date and location
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm" className="rounded-full border-emerald-200 text-emerald-800 hover:bg-emerald-50">
                    <Link href={marketContactHref(undefined, market.id)}>
                      <MapPin className="mr-1 h-4 w-4" aria-hidden="true" />
                      Ask us
                    </Link>
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="bg-gradient-to-br from-emerald-700 to-emerald-950 py-14 text-white">
        <div className="container grid gap-6 lg:grid-cols-[1fr_0.8fr] lg:items-center">
          <div>
            <h2 className="text-3xl font-semibold tracking-tight">Want the next menu?</h2>
            <p className="mt-3 max-w-2xl text-emerald-50/90">
              Sign up for the weekly menu and news from the market.
            </p>
            <div className="mt-5 grid gap-2 text-sm text-emerald-50/90 sm:grid-cols-3">
              {['Weekly menu emails', 'Market reminders', 'First access to limited batches'].map((item) => (
                <p key={item} className="flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-emerald-200" aria-hidden="true" />
                  {item}
                </p>
              ))}
            </div>
          </div>
          <RetentionForm
            intent="weekly_menu_email"
            source="weekly_menu_footer"
            title="Get weekly menu emails"
            description="Leave your email to get the weekly menu."
            cta="Email me the menu"
            collectEmail
            collectPhone={false}
            collectMarket
            marketOptions={marketOptions}
          />
        </div>
      </section>
    </main>
  );
}
