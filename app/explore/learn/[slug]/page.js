import Link from 'next/link';
import { redirect } from 'next/navigation';

export default async function LearnPage({ params }) {
  const {slug} = await params;
  if (slug !== 'sea-moss-101') redirect('/explore/learn');
  return <main className="min-h-screen bg-[#faf8f0] px-5 py-12 text-emerald-950">
    <article className="mx-auto max-w-2xl space-y-6 text-lg leading-8">
      <Link href="/explore/learn" className="inline-flex min-h-11 items-center underline">All flavor guides</Link>
      <h1 className="font-serif text-5xl">Sea moss in a drink</h1>
      <p>A flavor name tells you what a drink tastes like. It rarely tells you everything in the bottle. In Melon Rita, the first flavors are melon and strawberry, but the ingredient list also includes sea moss gel and ginger.</p>
      <h2 className="text-2xl font-semibold">Compare the recipes</h2>
      <p>Kissed by Gods pairs sea moss with basil and ginger. If you prefer green, herbal flavors, start there. For a fruitier blend, explore Melon Rita.</p>
      <p>Check the full label for your batch. If you avoid an ingredient, ask our team about the recipe and shared preparation before you order.</p>
      <div className="flex flex-wrap gap-4">
        <Link className="rounded-full bg-emerald-950 px-5 py-3 text-white" href="/product/melon-rita">Explore Melon Rita</Link>
        <Link className="px-3 py-3 underline" href="/product/kissed-by-gods">Explore Kissed by Gods</Link>
      </div>
    </article>
  </main>;
}
