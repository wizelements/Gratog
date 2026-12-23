import Link from 'next/link';

export const metadata = {
  title: 'Flavor guides | Taste of Gratitude',
  alternates: { canonical: '/explore/learn' },
};

export default function LearnPage() {
  return <main className="min-h-screen bg-[#faf8f0] px-5 py-12 text-emerald-950">
    <div className="mx-auto max-w-4xl">
      <h1 className="font-serif text-5xl">Get to know the bottles</h1>
      <p className="mt-4 max-w-xl text-lg">Start with a flavor you enjoy. Learn what goes into each blend and what to ask at the booth.</p>
      <div className="mt-8 grid gap-5 sm:grid-cols-2">
        <Link href="/explore/learn/sea-moss-101" className="rounded-3xl bg-emerald-950 p-7 text-white">
          <h2 className="text-2xl font-semibold">Sea moss in a drink</h2>
          <p className="mt-3">Compare two lemonades and learn how to read the complete ingredient list.</p>
        </Link>
        <Link href="/explore/ingredients" className="rounded-3xl border border-emerald-900/20 bg-white p-7">
          <h2 className="text-2xl font-semibold">Ingredient explorer</h2>
          <p className="mt-3">Browse individual ingredients by category.</p>
        </Link>
      </div>
      <Link href="/catalog" className="mt-8 inline-flex min-h-11 items-center font-semibold underline">Browse the bottles</Link>
    </div>
  </main>;
}
