'use client';

import { SERENBE_PICKUP } from '@/data/serenbe-pickup';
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
} from '@/data/weeklyMenu';

const ORDERING_STEPS = [
  { icon: ShoppingBag, title: 'Choose your favorites', text: 'Explore the menu and pick the flavors you love.' },
  { icon: Truck, title: 'Choose pickup or delivery', text: 'Tell us how you’d like to get your order. We’ll check what’s available in Georgia.' },
  { icon: Package, title: 'Get the details', text: 'We’ll confirm your items, pickup or delivery arrangements, and full price.' },
  { icon: CheckCircle2, title: 'Pay securely', text: 'You won’t be charged when you send a request. Pay through Square after we confirm it.' },
];

function availabilityLabel(product) {
  if (product.soldOut || product.inventoryStatus === 'sold_out') return 'Sold out';
  return 'Check availability';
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
            displayedOffer={{ price: displayPrice, size: displaySize }}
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
}) {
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

      <section className="bg-emerald-950 text-white">
        <div className="container grid items-center gap-6 py-7 sm:py-12 lg:grid-cols-[1.1fr_0.9fr] lg:gap-14">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-200">Made in Atlanta · Georgia orders only</p>
            <h1 className="mt-4 max-w-xl text-balance font-serif text-4xl leading-[1.04] tracking-tight sm:text-6xl lg:text-7xl">Fresh favorites. No market trip needed.</h1>
            <p className="mt-4 max-w-lg text-lg leading-7 text-emerald-50">Small-batch lemonades, juices and sea moss. Send a request at no charge. We’ll confirm the details and total before you pay.</p>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
              <Button asChild className="h-12 rounded-full bg-amber-100 px-7 text-base font-bold text-emerald-950 hover:bg-white">
                <Link href="/order-request">Start an order <ArrowRight className="ml-2 h-5 w-5" aria-hidden="true" /></Link>
              </Button>
              <Link className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4" href="/weekly-menu">Market pickup</Link>
            </div>
          </div>
          {weeklyProducts.filter(item => item.slug === 'melon-rita').slice(0,1).map(item => (
            <Link key={item.id} href="/product/melon-rita" aria-label="Explore Melon Rita"
              className="group block overflow-hidden rounded-[1.75rem] bg-[#faf6e9] text-emerald-950">
              <div className="relative h-56 sm:h-80 lg:h-[360px]">
                <ProductVisual product={item} priority sizes="(max-width: 768px) 90vw, 480px" imageClassName="!object-contain motion-reduce:transition-none motion-reduce:group-hover:scale-100" />
              </div>
              <div className="flex items-center justify-between gap-4 px-5 py-4">
                <div><strong className="text-xl">{item.name}</strong><p className="text-sm">Watermelon, strawberry and lime</p></div>
                <ArrowRight aria-hidden="true" />
              </div>
            </Link>
          ))}
        </div>
      </section>
      <div className="container flex flex-wrap gap-x-8 gap-y-2 border-b border-emerald-900/10 py-4 text-sm">
        <Link href="/order-request?fulfillment=delivery" className="inline-flex min-h-11 items-center gap-2 font-semibold text-emerald-900 underline underline-offset-4"><Truck aria-hidden="true" size={18}/>Start a delivery order</Link>
        <Link href="/contact?request=non-market-pickup" className="inline-flex min-h-11 items-center gap-2 font-semibold text-emerald-900 underline underline-offset-4"><MapPin aria-hidden="true" size={18}/>Ask about neighborhood pickup</Link>
        <p className="max-w-lg self-center text-stone-600">Pickup and delivery depend on your location and what’s available. Monday Browns Mill pickup is by request only.</p>
      </div>

      <section id="weekly-menu" className="scroll-mt-24 py-8 sm:py-12">
        <div className="container">
          <div className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Flavor guide</p>
              <h2 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">Explore the bottles.</h2>
              <p className="mt-4 max-w-2xl text-base leading-7 text-stone-600">
                Browse lemonades, juices, and sea moss favorites. For Serenbe pickup, check the weekly menu. For delivery or another pickup, send us your order details.
              </p>
            </div>
            <Button asChild className="h-12 rounded-full bg-emerald-700 px-6 text-white hover:bg-emerald-800">
              <Link href="/catalog">Browse the full shop</Link>
            </Button>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {weeklyProducts.map((product) => (
              <ProductMarketCard
                key={product.id}
                product={product}
                commerceProduct={getCommerceProduct(product)}
                priority={false}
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
              <h2 className="mt-2 text-3xl font-semibold sm:text-4xl">Planning a market visit?</h2>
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
                    <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">By confirmation</p>
                    <h3 className="mt-2 text-2xl font-semibold">{market.name}</h3>
                    <p className="mt-2 text-sm leading-6 text-stone-600">{market.id==='serenbe'?SERENBE_PICKUP:'Ask us for the next pickup date, time and meeting point.'}</p>
                  </div>
                  <Store className="h-8 w-8 text-emerald-700" aria-hidden="true" />
                </div>
                <div className="mt-5 grid gap-3 text-sm text-stone-700 sm:grid-cols-2">
                  <p className="rounded-2xl bg-stone-50 p-3">
                    <Clock className="mr-2 inline h-4 w-4 text-emerald-700" aria-hidden="true" />
                    {market.id==='serenbe'?'During market hours':'Confirm time'}
                  </p>
                  <p className="rounded-2xl bg-stone-50 p-3">
                    <MapPin className="mr-2 inline h-4 w-4 text-emerald-700" aria-hidden="true" />
                    {market.shortName}
                  </p>
                </div>
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  <Button asChild className="h-11 rounded-full bg-emerald-700 text-white hover:bg-emerald-800">
                    <Link href="/weekly-menu">Weekly menu</Link>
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
              <Link href="/order-request?fulfillment=delivery">Request delivery <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" /></Link>
            </Button>
            <div className="mt-6 grid gap-3">
              {[
                'Choose products from the regular online shop',
                'Include your full delivery address in the request',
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
