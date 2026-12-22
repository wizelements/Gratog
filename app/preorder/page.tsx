export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

import Link from 'next/link';
import { preorderEntryReview } from '@/lib/preorder/entry';
import PreorderClientPage from './PreorderClientPage';

export default async function PreorderPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const review = preorderEntryReview(await searchParams);
  if (review) {
    return <main id="preorder-main" className="mx-auto max-w-xl space-y-5 p-6">
      <h1 className="text-2xl font-bold">Let’s check the details first</h1>
      <p>{review.ambiguous
        ? 'This link has incomplete or conflicting details. Please tell us the product, size and pickup or delivery option you want.'
        : review.marketUnavailable
        ? 'We can’t confirm this pickup market. Please include your preferred market in your message.'
        : 'Please ask us to confirm the option, price and availability before you order.'}</p>
      <p>Nothing has been added, reserved or charged. You can edit the question before sending.</p>
      {review.choices.length > 0 ? <div className="flex flex-wrap gap-3">
        {review.choices.map(choice => <Link key={choice.id} href={choice.href}
          className="inline-block rounded-full bg-emerald-800 px-5 py-3 font-semibold text-white">
          Ask about {choice.name} pickup
        </Link>)}
      </div> : <Link className="inline-block rounded-full bg-emerald-800 px-5 py-3 font-semibold text-white" href={review.href}>
        Ask us about availability
      </Link>}
    </main>;
  }
  return <main id="preorder-main"><PreorderClientPage /></main>;
}
