'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Heart,
  Mail,
  MapPin,
  Package,
  ShoppingBag,
  Store,
  Truck,
  Users,
} from 'lucide-react';
import QuickAddButton from '@/components/QuickAddButton';
import ProductVisual from '@/components/ProductVisual';
import RetentionForm from '@/components/RetentionForm';
import TastingCounter from '@/components/home/TastingCounter';
import { JsonLd } from '@/components/JsonLd';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { getActiveMarketPickups } from '@/data/markets';
import {
  getCategoryLabel,
  normalizeProductKey,
  toStorefrontProduct,
} from '@/data/products';
import {
  getWeeklyMenuProducts,
  buildWeeklyMenu,
} from '@/data/weeklyMenu';

const ORDERING_STEPS = [
  { icon: ShoppingBag, title: 'Choose your favorites', text: 'Explore the menu and pick the flavors you love.' },
  { icon: Truck, title: 'Choose pickup or delivery', text: 'Tell us how you’d like to get your order. We’ll check what’s available in Georgia.' },
  { icon: Package, title: 'Get the details', text: 'We’ll confirm your items, pickup or delivery arrangements, and full price.' },
  { icon: CheckCircle2, title: 'Pay securely', text: 'You won’t be charged when you send a request. Pay through Square after we confirm it.' },
];

function availabilityLabel(product) {
  if (product.soldOut || product.inventoryStatus === 'sold_out') return 'Sold out';
  if (product.inventoryStatus === 'limited' || product.weeklyStatus === 'limited') return 'Small batch';
  if (product.preorderOnly || product.isPreorder) return 'Reserve for pickup';
  return 'Available this week';
}

function ProductMarketCard({ product, commerceProduct = null, priority = false }) {
  const storefrontProduct = useMemo(
    () => commerceProduct || toStorefrontProduct(product),
    [commerceProduct, product]
  );
  const displayPrice = Number(storefrontProduct?.price ?? product.price ?? 0);
  const displaySize =
    storefrontProduct?.size ||
    storefrontProduct?.variantLabel ||
    storefrontProduct?.variations?.[0]?.name ||
    product.sizes?.[0] ||
    '';

  return (
    <Card className="group flex h-full flex-col overflow-hidden rounded-[1.5rem] border border-emerald-900/10 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg">
      <Link href={`/product/${product.slug}`} className="block">
        <div className="relative aspect-[4/3] overflow-hidden bg-stone-100">
          <ProductVisual
            product={storefrontProduct || product}
            priority={priority}
            sizes="(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 31vw"
          />
          <span className="absolute left-3 top-3 rounded-full bg-white/95 px-3 py-1 text-xs font-semibold text-emerald-900 shadow-sm">
            {availabilityLabel(product)}
          </span>
        </div>
      </Link>
      <CardContent className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">
              {getCategoryLabel(product.category)}
            </p>
            <Link href={`/product/${product.slug}`} className="mt-1 block text-xl font-semibold leading-tight text-stone-950 hover:text-emerald-800">
              {product.name}
            </Link>
          </div>
          <p className="shrink-0 text-lg font-bold text-emerald-800">
            {displayPrice > 0 ? `$${displayPrice.toFixed(2)}` : 'See details'}
            {displaySize ? <span className="ml-1 text-xs font-medium text-stone-500">· {displaySize}</span> : null}
          </p>
        </div>
        <p className="mt-3 text-sm leading-6 text-stone-600">{product.shortDescription}</p>
        <div className="mt-auto pt-5">
          <QuickAddButton
            product={storefrontProduct}
            selectedVariant={storefrontProduct?.variations?.[0]}
            className="h-11 w-full rounded-full bg-emerald-700 text-white hover:bg-emerald-800"
          />
        </div>
      </CardContent>
    </Card>
  );
}

export default function HomePageClient({
  initialFeaturedProducts = [],
  organizationSchema,
  faqSchema,
  weekStart,
  weekEnd,
}) {
  const weeklyMenu = useMemo(() => buildWeeklyMenu(weekStart, weekEnd), [weekStart, weekEnd]);
  const weeklyProducts = useMemo(() => getWeeklyMenuProducts('all').slice(0, 6), []);
  const commerceProductByKey = useMemo(() => {
    const map = new Map();
    (Array.isArray(initialFeaturedProducts) ? initialFeaturedProducts : []).forEach((product) => {
      [product?.curatedProductId, product?.id, product?.slug, product?.name]
        .map(normalizeProductKey)
        .filter(Boolean)
        .forEach((key) => map.set(key, product));
    });
    return map;
  }, [initialFeaturedProducts]);
  const getCommerceProduct = (product) =>
    commerceProductByKey.get(normalizeProductKey(product.id)) ||
    commerceProductByKey.get(normalizeProductKey(product.slug)) ||
    commerceProductByKey.get(normalizeProductKey(product.name)) ||
    null;

  return (
    <main className="min-h-screen bg-[#fbfaf5] text-stone-950">
      <JsonLd id="home-organization-schema" data={organizationSchema} />
      <JsonLd id="home-faq-schema" data={faqSchema} />

      <section className="border-b border-emerald-900/10 bg-[#15382b] text-[#fffcf2]">
        <div className="container grid gap-7 py-9 sm:gap-10 sm:py-14 lg:grid-cols-[1fr_0.94fr] lg:items-center lg:py-16">
          <div>
            <p className="mb-3 text-sm font-medium text-[#d7e3b8]">Made in small batches in Atlanta</p>
            <h1 className="max-w-3xl text-balance font-serif text-4xl leading-[1.04] tracking-tight sm:text-6xl lg:text-7xl">
              Fresh lemonades, juices &amp; sea moss
            </h1>
            <p className="mt-4 max-w-xl text-base leading-7 text-[#edf2df] sm:text-lg">
              Find a flavor you love, request Georgia pickup or delivery, or come see us at Serenbe.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button asChild className="h-12 rounded-full bg-[#f2dfa4] px-6 font-semibold text-emerald-950 hover:bg-[#fff0bb]">
                <Link href="/catalog">Shop drinks &amp; sea moss <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" /></Link>
              </Button>
              <Link href="/markets" className="inline-flex min-h-12 items-center px-2 font-semibold text-white underline underline-offset-4">
                Visit us at Serenbe
              </Link>
            </div>
          </div>
          <TastingCounter />
        </div>
      </section>

      <section className="border-b border-emerald-900/10 bg-[#edf1e1] py-6">
        <div className="container grid items-center gap-4 sm:grid-cols-[1fr_auto]">
          <div>
            <h2 className="text-lg font-semibold text-emerald-950">Pickup and delivery in Georgia</h2>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-stone-700">
              Pickup and delivery depend on your location and what’s available. We’ll confirm the details and total before you pay. Monday Browns Mill pickup is by request only.
            </p>
          </div>
          <Button asChild className="h-12 w-fit rounded-full bg-emerald-800 px-6 text-white hover:bg-emerald-900">
            <Link href="/order-request">Start an order</Link>
          </Button>
        </div>
      </section>

      <section id="weekly-menu" className="scroll-mt-24 py-14 sm:py-16">
        <div className="container">
          <div className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Browse the regular online shop</p>
              <h2 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">Find your favorites.</h2>
              <p className="mt-4 max-w-2xl text-base leading-7 text-stone-600">
                Browse lemonades, juices, and sea moss favorites. For Serenbe pickup, check the weekly menu. For delivery or another pickup, send us your order details.
              </p>
            </div>
            <Button asChild className="h-12 rounded-full bg-emerald-700 px-6 text-white hover:bg-emerald-800">
              <Link href="/catalog">Browse the full shop</Link>
            </Button>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {weeklyProducts.map((product, index) => (
              <ProductMarketCard
                key={product.id}
                product={product}
                commerceProduct={getCommerceProduct(product)}
                priority={index < 3}
              />
            ))}
          </div>
        </div>
      </section>

      <section className="border-y border-emerald-900/10 bg-white py-14">
        <div className="container">
          <div className="mb-8 text-center">
            <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Ordering made simple</p>
            <h2 className="mt-2 text-3xl font-semibold sm:text-4xl">Your favorites, your way.</h2>
            <p className="mx-auto mt-3 max-w-2xl text-stone-600">Choose your favorites, tell us how you’d like to receive them, and we’ll confirm the details before you pay.</p>
          </div>
          <div className="grid gap-4 md:grid-cols-4">
            {ORDERING_STEPS.map(({ icon: Icon, title, text }, index) => (
              <div key={title} className="rounded-[1.5rem] border border-stone-200 bg-[#fbfaf5] p-5">
                <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-emerald-700 text-white">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Step {index + 1}</p>
                <h3 className="mt-2 text-lg font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-stone-600">{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="markets" className="py-14">
        <div className="container">
          <div className="mb-8 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Market pickup</p>
              <h2 className="mt-2 text-3xl font-semibold sm:text-4xl">See where we’ll be.</h2>
            </div>
            <Button asChild variant="outline" className="h-12 rounded-full border-emerald-200 text-emerald-800 hover:bg-emerald-50">
              <Link href="/markets">Full market details</Link>
            </Button>
          </div>
          <div className="grid gap-5 lg:grid-cols-3">
            {getActiveMarketPickups().slice(0, 3).map((market) => (
              <article key={market.id} className="rounded-[1.5rem] border border-emerald-900/10 bg-white p-6 shadow-sm">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">{market.pickupDays}</p>
                    <h3 className="mt-2 text-2xl font-semibold">{market.name}</h3>
                    <p className="mt-2 text-sm leading-6 text-stone-600">{market.description}</p>
                  </div>
                  <Store className="h-8 w-8 text-emerald-700" aria-hidden="true" />
                </div>
                <div className="mt-5 grid gap-3 text-sm text-stone-700 sm:grid-cols-2">
                  <p className="rounded-2xl bg-stone-50 p-3">
                    <Clock className="mr-2 inline h-4 w-4 text-emerald-700" aria-hidden="true" />
                    {market.hours}
                  </p>
                  <p className="rounded-2xl bg-stone-50 p-3">
                    <MapPin className="mr-2 inline h-4 w-4 text-emerald-700" aria-hidden="true" />
                    {market.shortName}
                  </p>
                </div>
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  <Button asChild className="h-11 rounded-full bg-emerald-700 text-white hover:bg-emerald-800">
                    <Link href="/weekly-menu">Preorder for pickup</Link>
                  </Button>
                  <Button asChild variant="outline" className="h-11 rounded-full border-emerald-200 text-emerald-800 hover:bg-emerald-50">
                    <Link href={`/markets#${market.id}`}>Market details</Link>
                  </Button>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="delivery" className="border-y border-emerald-900/10 bg-emerald-950 py-14 text-white">
        <div className="container grid gap-8 lg:grid-cols-[1fr_0.9fr] lg:items-start">
          <div>
            <Truck className="h-8 w-8 text-emerald-200" aria-hidden="true" />
            <p className="mt-5 text-sm font-bold uppercase tracking-[0.18em] text-emerald-200">Interested in delivery?</p>
            <h2 className="mt-2 text-3xl font-semibold sm:text-4xl">Fresh favorites, brought to you.</h2>
            <p className="mt-4 max-w-2xl leading-8 text-emerald-50/90">
              Tell us what you’d like and where you are. We’ll let you know if delivery is available and confirm the cost before you pay.
            </p>
            <Button asChild className="mt-6 h-12 rounded-full bg-white px-7 font-bold text-emerald-950 hover:bg-emerald-50">
              <Link href="/order-request">Start a delivery order <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" /></Link>
            </Button>
            <Link href="/contact?request=non-market-pickup" className="ml-0 mt-2 inline-flex min-h-11 items-center px-2 text-sm font-semibold underline underline-offset-4 sm:ml-3">
              Ask about neighborhood pickup
            </Link>
            <div className="mt-6 grid gap-3">
              {[
                'Choose products from the regular online shop',
                'Enter your complete delivery address during checkout',
                'Review the final total before paying',
              ].map((item) => (
                <p key={item} className="flex items-start gap-3 text-sm text-emerald-50">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-200" aria-hidden="true" />
                  {item}
                </p>
              ))}
            </div>
          </div>
          <RetentionForm
            intent="scheduled_delivery_interest"
            source="homepage_delivery"
            title="Outside our current delivery area?"
            description="Tell us your neighborhood and preferred day. We’ll let you know if delivery becomes available. This won’t place an order."
            cta="Keep me updated"
            collectMessage
            messagePlaceholder="Neighborhood or ZIP + preferred delivery day/time"
            successTitle="Thanks for letting us know!"
            successDescription="We’ll keep your area in mind and reach out if delivery becomes available."
          />
        </div>
      </section>

      <section id="events" className="py-14">
        <div className="container grid gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-center">
          <div>
            <Users className="h-8 w-8 text-emerald-700" aria-hidden="true" />
            <p className="mt-5 text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Book Taste of Gratitude</p>
            <h2 className="mt-2 text-3xl font-semibold sm:text-4xl">Bring the market experience to your event.</h2>
            <p className="mt-4 max-w-2xl leading-8 text-stone-700">
              From golf tournaments to corporate gatherings and neighborhood celebrations, we’d love to bring our drinks and sea moss favorites to your event. Tell us what you’re planning, and we’ll help you find the right menu and setup.
            </p>
            <div className="mt-6 flex flex-wrap gap-2 text-sm">
              {['Golf tournaments', 'Corporate events', 'Community events', 'Wellness events', 'Private gatherings', 'Pop-ups + vendor opportunities'].map((item) => (
                <span key={item} className="rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-emerald-900">
                  {item}
                </span>
              ))}
            </div>
            <Button asChild className="mt-7 h-12 rounded-full bg-emerald-700 px-7 text-white hover:bg-emerald-800">
              <Link href="/events">Book us for an event <ArrowRight className="ml-2 h-4 w-4" /></Link>
            </Button>
          </div>
          <div className="rounded-[2rem] border border-emerald-900/10 bg-white p-6 shadow-sm">
            <p className="text-sm font-bold uppercase tracking-[0.16em] text-emerald-700">Let’s make it a good fit</p>
            <div className="mt-5 grid gap-4 text-sm text-stone-700">
              <p className="rounded-2xl bg-stone-50 p-4"><Store className="mr-2 inline h-4 w-4 text-emerald-700" />Vendor setup and product sales</p>
              <p className="rounded-2xl bg-stone-50 p-4"><Package className="mr-2 inline h-4 w-4 text-emerald-700" />A menu and quantities that suit your event</p>
              <p className="rounded-2xl bg-stone-50 p-4"><Users className="mr-2 inline h-4 w-4 text-emerald-700" />Samples and friendly product conversations</p>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-stone-100/70 py-14">
        <div className="container grid gap-8 lg:grid-cols-2">
          <div className="rounded-[2rem] bg-white p-6 shadow-sm">
            <Heart className="h-8 w-8 text-emerald-700" aria-hidden="true" />
            <p className="mt-4 text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">The story behind every batch</p>
            <h2 className="mt-2 text-3xl font-semibold">Meet Jenneisha. Discover what started it all.</h2>
            <p className="mt-4 leading-8 text-stone-700">
              Jenneisha’s own journey led her to fresh juice, making sea moss, and a request to create products for Ted’s Gym. Today, she brings those small-batch favorites to Atlanta and Serenbe.
            </p>
            <Button asChild variant="outline" className="mt-6 h-11 rounded-full border-emerald-200 text-emerald-800 hover:bg-emerald-50">
              <Link href="/about">Meet our founder</Link>
            </Button>
          </div>
          <div className="rounded-[2rem] bg-white p-6 shadow-sm">
            <Mail className="h-8 w-8 text-emerald-700" aria-hidden="true" />
            <p className="mt-4 text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Have a flavor in mind?</p>
            <h2 className="mt-2 text-3xl font-semibold">Tell us what you’re craving.</h2>
            <p className="mt-4 leading-8 text-stone-700">
              Missing a favorite flavor? Send us a request. We’ll confirm what’s available, the price, and pickup details before you place an order.
            </p>
            <Button asChild variant="outline" className="mt-6 h-11 rounded-full border-emerald-200 text-emerald-800 hover:bg-emerald-50">
              <Link href="/request-a-flavor">Request a flavor</Link>
            </Button>
          </div>
        </div>
      </section>

      <section className="bg-gradient-to-br from-emerald-700 to-emerald-950 py-14 text-white">
        <div className="container grid gap-6 lg:grid-cols-[1fr_0.8fr] lg:items-center">
          <div>
            <Mail className="h-8 w-8 text-emerald-200" aria-hidden="true" />
            <h2 className="mt-4 text-3xl font-semibold sm:text-4xl">Good things are coming next week.</h2>
            <p className="mt-3 max-w-2xl leading-7 text-emerald-50/90">
              Get the next menu, market pickup reminders, and first word on returning favorites.
            </p>
          </div>
          <RetentionForm
            intent="email_signup"
            source="homepage_retention_footer"
            title="The weekly menu, in your inbox"
            description="Get the next menu and market pickup reminder."
            cta="Send me the weekly menu"
          />
        </div>
      </section>
    </main>
  );
}
