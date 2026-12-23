import { SERENBE_PICKUP } from '@/data/serenbe-pickup';
import Link from 'next/link';
import FlavorFinder from '@/components/market/FlavorFinder';
import { notFound } from 'next/navigation';
import { getActiveMarketPickups } from '@/data/markets';
import { marketContactHref, sizeInquiryHref } from '@/lib/request-handoff.mjs';
import { getStorefrontCatalogSnapshot } from '@/lib/storefront-products';
import {
  buildMarketQrMenu,
  MARKET_INFORMATIONAL_CATEGORIES,
  resolveMarketQrId,
} from '@/lib/market-qr-policy';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const metadata = {
  title: 'Market Menu | Taste of Gratitude',
  description: 'Browse drinks and sea moss. Ask our team about the next market date, location and product availability.',
};

type PageProps = { params: Promise<{ market: string }> };

export default async function MarketQrPage({ params }: PageProps) {
  const requested = (await params).market;
  const marketId = resolveMarketQrId(requested);
  if (!marketId) notFound();
  const market = getActiveMarketPickups().find(item => item.id === marketId);
  if (!market) notFound();

  // Read only. No stock should be inferred from a weekly menu, Square's
  // catalog flags, or an unaudited per-market inventory.
  let storefrontProducts: any[] = [];
  try {
    const result = await getStorefrontCatalogSnapshot();
    storefrontProducts = Array.isArray(result.products) ? result.products : [];
  } catch {
    // Approved prices and known ingredients remain browsable without DB.
    // Availability continues to be explicitly unverified.
  }
  const entries = buildMarketQrMenu(storefrontProducts);
  const groups = [
    { id: 'lemonade', title: 'Bottled Lemonades', detail: '16 oz bottles, ask about available flavors' },
    { id: 'juice', title: 'Bottled Juices', detail: 'Fresh bottled drinks, ask about current batches' },
    { id: 'gel', title: 'Sea Moss Gel', detail: 'Ask about jar sizes and availability' },
  ] as const;
  const inquiryHref = marketContactHref('', market.id);

  return (
    <main className="min-h-screen bg-[#faf8f2] text-stone-950">
      <header className="bg-emerald-950 text-white">
        <div className="mx-auto max-w-3xl px-5 py-8 sm:py-11">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-200">Taste of Gratitude · Market Menu</p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">Explore our market favorites</h1>
          <h2 className="mt-5 text-xl font-semibold text-white">{market.name}</h2>
          <p className="mt-4 max-w-xl text-sm leading-6 text-emerald-50">
            Browse ingredients and prices here. {market.id==='serenbe'?SERENBE_PICKUP:'Ask us to confirm the date, location and availability.'}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <a href="#bottled-menu" className="rounded-full bg-white px-5 py-3 text-sm font-bold text-emerald-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">See bottled menu</a>
            <a href="#booth-menu" className="rounded-full border border-emerald-200 px-5 py-3 text-sm font-bold text-white">Prepared drinks & food</a>
            <Link href={inquiryHref} className="rounded-full border border-emerald-200 px-5 py-3 text-sm font-bold text-white">
              Ask about {market.shortName}
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-10 px-4 py-8 sm:px-5">
        <section aria-label="Market availability" className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h2 className="font-bold text-amber-950">See something you love?</h2>
          <p className="mt-2 text-sm leading-6 text-amber-950">
            Nothing here is an online order, reservation or payment. Ask us about a product below or check with our team at the booth.
          </p>
        </section>

        <FlavorFinder lemonades={entries.filter((item) => item.kind === 'lemonade')} />

        <section id="bottled-menu" aria-labelledby="bottled-heading" className="scroll-mt-5">
          <h2 id="bottled-heading" className="text-2xl font-bold">Bottled drinks & sea moss</h2>
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Please confirm the full ingredient list with us before ordering, especially if you have allergies.
          </p>
          {groups.map(group => (
            <section key={group.id} aria-label={group.title} className="mt-7">
              <h3 className="text-xl font-semibold">{group.title}</h3>
              <p className="mt-1 text-sm text-stone-600">{group.detail}</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {entries.filter(item => item.kind === group.id).map(item => (
                  <article id={`flavor-${item.slug}`} key={item.slug} className="scroll-mt-5 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <h4 className="font-bold leading-6">{item.name}</h4>
                      <span className="shrink-0 text-lg font-bold tabular-nums text-emerald-800">
                        ${(item.approvedPriceCents / 100).toFixed(2)}
                      </span>
                    </div>
                    {item.ingredients.length ? (
                      <p className="mt-3 text-sm leading-6 text-stone-700">
                        <span className="font-semibold">Ingredients:</span> {item.ingredients.join(' · ')}
                      </p>
                    ) : (
                      <p className="mt-3 text-sm leading-6 text-stone-700">
                        Ask our team for the full ingredient and allergen information before ordering.
                      </p>
                    )}
                    {item.allergens.length > 0 && (
                      <p className="mt-2 text-sm font-semibold text-stone-700">Allergen notes: {item.allergens.join(' · ')}</p>
                    )}
                    <Link href={sizeInquiryHref(item.slug, item.kind === 'lemonade' ? '16 oz' : null, item.approvedPriceCents, market.id, null)}
                      className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-emerald-800 underline underline-offset-4">
                      Ask about {item.name}
                    </Link>
                  </article>
                ))}
              </div>
            </section>
          ))}
        </section>

        <section id="booth-menu" aria-labelledby="booth-heading" className="scroll-mt-5">
          <h2 id="booth-heading" className="text-2xl font-bold">Explore the booth menu</h2>
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Ask about available flavors, prices and allergens. Order prepared items in person when available.
          </p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {MARKET_INFORMATIONAL_CATEGORIES.map(category => (
              <article key={category.id} className="rounded-2xl border border-stone-200 bg-white p-5">
                <h3 className="font-bold">{category.label}</h3>
                <p className="mt-2 text-sm leading-6 text-stone-600">{category.detail}</p>
                <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-emerald-800">Ask at booth · Not sold online</p>
              </article>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-emerald-100 bg-white p-5">
          <h2 className="text-lg font-bold">Planning a future market visit?</h2>
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Tell us what you’re looking for and when you’d like to visit. Wait for our team to confirm the details before making a trip.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link href={inquiryHref}
              className="rounded-full border border-emerald-700 px-5 py-3 text-sm font-semibold text-emerald-900">
              Ask about visiting {market.shortName}
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
