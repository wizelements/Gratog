'use client';

import { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle,
  Package,
  Shield,
  Sparkles,
  SunMedium,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import ProductVisual from '@/components/ProductVisual';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { requestProductKey } from '@/lib/commerce/request-options';
import { isArchivedProduct, marketContactHref, sizeInquiryHref } from '@/lib/request-handoff.mjs';

// Serenbe is an inquiry topic. Only an explicitly confirmed event can supply visit details.
const pickupInquiry = marketContactHref(null, 'serenbe');

interface ProductItem {
  id: string;
  productKey: string;
  name: string;
  category: string;
  emoji: string;
  price: number;
  image?: string;
  description?: string;
  isPopular?: boolean;
  isNew?: boolean;
}

const TRUST_POINTS = [
  { icon: Package, label: 'Made fresh in small batches' },
  { icon: Shield, label: 'No charge to ask' },
  { icon: Sparkles, label: 'Ask questions and explore flavors' },
];

const FAQ_ITEMS = [
  {
    question: 'When and where can I pick up?',
    answer: 'We haven’t confirmed the next Serenbe date or location. Please wait for a reply with the date, time and exact pickup address before you travel.',
  },
  {
    question: 'Does my message reserve a flavor?',
    answer: 'Sending a question doesn’t hold any products or take payment. Ask us to confirm the flavor, size, quantity and price.',
  },
  {
    question: 'What if I already have a confirmation?',
    answer: 'Use the details in your own confirmation. If anything is missing, include your reference when you ask us about pickup.',
  },
];

function ProductPreviewCard({ product }: { product: ProductItem }) {
  return (
    <Link
      href={sizeInquiryHref(product.productKey, null, Math.round(product.price * 100), 'serenbe', null)}
      className="group flex min-w-[210px] max-w-[230px] snap-start gap-3 rounded-2xl border border-stone-200 bg-white p-3 shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-md lg:min-w-0 lg:max-w-none"
    >
      <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-emerald-50">
        <ProductVisual
          product={product}
          sizes="80px"
        />
      </div>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-semibold leading-5 text-stone-950 group-hover:text-emerald-800">
          {product.name}
        </p>
        <p className="mt-1 text-sm font-bold text-emerald-800">${product.price.toFixed(2)}</p>
        <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-stone-500">
          Ask about pickup <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </p>
      </div>
    </Link>
  );
}

function getCategoryAndEmoji(product: any) {
  const name = (product.name || '').toLowerCase();
  const rawCategory = String(
    product.category ||
    product.categoryId ||
    product.categoryLabel ||
    product.displayCategory ||
    product.intelligentCategory ||
    product.categoryData?.name ||
    ''
  ).toLowerCase();
  const haystack = `${rawCategory} ${name}`;
  let category = 'specials';
  let emoji = product.emoji || '🛍️';

  if (haystack.includes('lemonade') || haystack.includes('juice') || haystack.includes('drink') || rawCategory === 'lemonades') {
    category = 'lemonades';
    emoji = '🍋';
  } else if (haystack.includes('moss') || haystack.includes('gel') || rawCategory === 'gels') {
    category = 'sea-moss';
    emoji = '🌿';
  } else if (haystack.includes('refresher')) {
    category = 'refreshers';
    emoji = '🍹';
  } else if (haystack.includes('shot')) {
    category = 'shots';
    emoji = '🥃';
  }

  return { category, emoji };
}

export default function MarketsPage() {
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchProducts = async () => {
      try {
        const response = await fetch('/api/storefront/catalog', {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        });

        if (!response.ok) throw new Error('Failed to fetch products');

        const data = await response.json();
        const transformedProducts = (data.products || [])
          .filter((p: any) => !isArchivedProduct(p) && !p.soldOut && !p.isDeleted && !p.is_deleted && p.available !== false && (p.inStock !== false || p.isPreorder === true || p.purchaseStatus === 'preorder'))
          .map((p: any) => {
            const { category, emoji } = getCategoryAndEmoji(p);
            const name = (p.name || '').toLowerCase();

            return {
              id: p.id,
              productKey: requestProductKey(p.curatedProductId || p.slug || p.id),
              name: p.name,
              category,
              emoji,
              price: Number(p.price ?? p.priceCents / 100),
              image: p.image,
              description: p.description,
              isPopular: p.isPopular || name.includes('original'),
              isNew: p.isNew || false,
            };
          });

        setProducts(transformedProducts.filter((item: ProductItem) =>
          item.productKey && Number.isFinite(item.price) && item.price > 0));
      } catch (error) {
        console.error('Failed to fetch products:', error);
        // Never invent a sellable menu or price when the live catalog is unavailable.
        setProducts([]);
      } finally {
        setLoading(false);
      }
    };

    fetchProducts();
  }, []);

  const featuredProducts = useMemo(() => {
    const priority = ['sea-moss', 'lemonades', 'shots', 'juices', 'refreshers'];
    const priorityRank = (category: string) => {
      const index = priority.indexOf(category);
      return index === -1 ? 99 : index;
    };

    return [...products]
      .sort((a, b) => {
        const popularDelta = Number(!!b.isPopular) - Number(!!a.isPopular);
        if (popularDelta !== 0) return popularDelta;
        return priorityRank(a.category) - priorityRank(b.category);
      })
      .slice(0, 6);
  }, [products]);

  return (
    <div className="min-h-screen bg-[#fbfaf5] text-stone-950">
      <header className="overflow-hidden border-b border-emerald-900/10 bg-gradient-to-b from-[#f6f2e8] via-[#fbfaf5] to-white">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:px-8 lg:py-16">
          <div>
            <p className="mb-4 inline-flex rounded-full border border-emerald-200 bg-white/80 px-4 py-2 text-xs font-bold uppercase tracking-[0.18em] text-emerald-800 shadow-sm">
              Taste of Gratitude • Georgia
            </p>
            <h1 className="max-w-3xl text-balance text-4xl font-semibold leading-[1.05] tracking-tight text-stone-950 sm:text-5xl lg:text-6xl">
              Ask about Serenbe pickup.
            </h1>
            <p className="mt-5 max-w-2xl text-lg leading-8 text-stone-700 sm:text-xl">
              Serenbe pickup is during market hours on dates we attend. Our next pickup date, time and address are unconfirmed. Please check with us before traveling. Orders are for Georgia only.
            </p>

            <div className="mt-7 grid gap-3 sm:flex sm:flex-wrap">
              <Button asChild className="min-h-[52px] rounded-full bg-emerald-700 px-7 text-base font-semibold text-white shadow-lg shadow-emerald-900/15 hover:bg-emerald-800">
                <Link href={pickupInquiry}>Ask about pickup</Link>
              </Button>
              <Button asChild variant="outline" className="min-h-[52px] rounded-full border-emerald-200 bg-white px-7 text-base font-semibold text-emerald-900 hover:bg-emerald-50">
                <Link href="/weekly-menu">View weekly menu</Link>
              </Button>
            </div>

            <div className="mt-7 grid gap-3 sm:grid-cols-3">
              {TRUST_POINTS.map(({ icon: Icon, label }) => (
                <div key={label} className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white/80 px-4 py-3 text-sm font-medium text-stone-700 shadow-sm">
                  <Icon className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
                  <span>{label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-xl lg:max-w-none">
            <div className="relative aspect-[4/3] overflow-hidden rounded-[2rem] border border-white/80 bg-emerald-950 shadow-2xl shadow-emerald-950/15">
              <Image
                src="/images/gratog-bg.PNG"
                alt="Taste of Gratitude drinks and sea moss products at the market"
                fill
                priority
                sizes="(min-width: 1024px) 46vw, 100vw"
                className="object-cover opacity-85"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-emerald-950/70 via-emerald-950/10 to-transparent" />
              <div className="absolute bottom-4 left-4 right-4 rounded-3xl border border-white/20 bg-white/90 p-4 shadow-xl backdrop-blur sm:bottom-6 sm:left-6 sm:right-6 sm:p-5">
                <p className="text-sm font-bold text-emerald-900">How to ask about pickup</p>
                <ol className="mt-3 grid gap-2 text-sm text-stone-700 sm:grid-cols-3">
                  <li className="rounded-2xl bg-emerald-50 p-3"><span className="font-semibold text-stone-950">1.</span> Browse</li>
                  <li className="rounded-2xl bg-emerald-50 p-3"><span className="font-semibold text-stone-950">2.</span> Ask</li>
                  <li className="rounded-2xl bg-emerald-50 p-3"><span className="font-semibold text-stone-950">3.</span> Wait for a reply</li>
                </ol>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-32 pt-10 sm:px-6 sm:pb-36 sm:pt-14 md:pb-14 lg:px-8">
        <section id="market-list" data-market-status="inquiry-only" className="scroll-mt-24">
          <div id="serenbe" className="grid scroll-mt-24 gap-5 rounded-[2rem] border border-emerald-900/10 bg-white p-6 shadow-sm sm:p-8 lg:grid-cols-[1fr_auto] lg:items-center">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-stone-950 sm:text-3xl">What would you like to pick up?</h2>
              <p className="mt-3 max-w-2xl leading-7 text-stone-600">
                Tell us the flavor, size and quantity you have in mind. Ask us to confirm the price and whether pickup is possible.
                You can edit your message before sending it.
              </p>
            </div>
            <Button asChild className="h-12 rounded-full bg-emerald-700 px-6 text-white hover:bg-emerald-800">
              <Link href={pickupInquiry}>Ask about Serenbe pickup</Link>
            </Button>
          </div>
          <aside aria-labelledby="serenbe-hours" className="mt-5 rounded-2xl bg-emerald-50 p-5 text-sm leading-6 text-emerald-950">
            <h2 id="serenbe-hours" className="font-semibold">Serenbe Farmers Market</h2>
            <p>Regular market hours, 9:00 AM – 12:00 PM. Confirm our next visit and pickup location before traveling.</p>
          </aside>
        </section>

        <section className="mt-12 rounded-[2rem] border border-emerald-900/10 bg-emerald-950 p-5 text-white shadow-xl shadow-emerald-950/10 sm:p-6 lg:p-8">
          <div className="grid gap-6 lg:grid-cols-[0.8fr_1.2fr] lg:items-center">
            <div>
              <p className="inline-flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-emerald-100">
                <SunMedium className="h-4 w-4" aria-hidden="true" />
                From the catalog
              </p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight">A few fresh favorites to explore.</h2>
              <p className="mt-3 text-emerald-50/90">
                Select a flavor to ask about the listed price and availability. Your message won’t reserve an item.
              </p>
              <Button asChild className="mt-5 h-12 rounded-full bg-white text-emerald-950 hover:bg-emerald-50">
                <Link href="/catalog">
                  Browse Full Catalog
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            </div>

            {loading ? (
              <div className="flex snap-x gap-3 overflow-x-auto pb-2 scrollbar-hide">
                {[1, 2, 3].map(item => (
                  <div key={item} className="h-28 min-w-[210px] animate-pulse snap-start rounded-2xl bg-white/15" />
                ))}
              </div>
            ) : featuredProducts.length > 0 ? (
              <div className="flex snap-x gap-3 overflow-x-auto pb-2 scrollbar-hide lg:grid lg:grid-cols-2 lg:overflow-visible lg:pb-0">
                {featuredProducts.map((product) => (
                  <ProductPreviewCard key={product.id} product={product} />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-white/15 bg-white/10 p-5 text-emerald-50">
                We couldn’t load today’s favorites.{' '}
                <Link className="font-semibold underline" href={pickupInquiry}>Ask about a flavor.</Link>
              </div>
            )}
          </div>
        </section>

        <section className="mt-12 grid gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-start">
          <div>
            <p className="inline-flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-emerald-800">
              <CheckCircle className="h-4 w-4" aria-hidden="true" />
              Market FAQ
            </p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-stone-950">Pickup questions.</h2>
            <p className="mt-3 text-base leading-7 text-stone-600">
              Check these details before making plans.
            </p>
          </div>
          <Accordion type="single" collapsible className="rounded-[1.75rem] border border-stone-200 bg-white px-5 shadow-sm">
            {FAQ_ITEMS.map((item, index) => (
              <AccordionItem key={item.question} value={`faq-${index}`} className="border-stone-200 last:border-0">
                <AccordionTrigger className="py-5 text-left text-base font-semibold text-stone-950 hover:no-underline">
                  {item.question}
                </AccordionTrigger>
                <AccordionContent className="text-base leading-7 text-stone-600">
                  {item.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>

        <section className="mt-12 rounded-[2rem] bg-gradient-to-br from-emerald-700 to-emerald-950 p-6 text-white shadow-xl shadow-emerald-950/15 sm:p-8 lg:p-10">
          <div className="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-center">
            <div>
              <h2 className="text-3xl font-semibold tracking-tight">Found something you love?</h2>
              <p className="mt-3 max-w-2xl text-emerald-50/90">
                Browse the weekly menu or ask whether we can arrange pickup.
              </p>
            </div>
            <div className="grid gap-3 sm:flex">
              <Button asChild className="h-12 rounded-full bg-white px-6 text-emerald-950 hover:bg-emerald-50">
                <Link href="/weekly-menu">View Weekly Menu</Link>
              </Button>
              <Button asChild variant="outline" className="h-12 rounded-full border-white/30 bg-transparent px-6 text-white hover:bg-white/10 hover:text-white">
                <Link href={pickupInquiry}>Ask about pickup</Link>
              </Button>
            </div>
          </div>
        </section>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-emerald-900/10 bg-white/95 px-4 py-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-2xl backdrop-blur md:hidden" aria-label="Market quick actions">
        <div className="grid grid-cols-2 gap-3">
          <Button asChild className="h-12 rounded-full bg-emerald-700 text-white hover:bg-emerald-800">
            <Link href="/weekly-menu">View Weekly Menu</Link>
          </Button>
          <Button asChild variant="outline" className="h-12 rounded-full border-emerald-200 text-emerald-900 hover:bg-emerald-50">
            <Link href={pickupInquiry}>Ask about pickup</Link>
          </Button>
        </div>
      </nav>
    </div>
  );
}
