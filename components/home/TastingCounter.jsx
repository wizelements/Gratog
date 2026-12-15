'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ZoomIn, ZoomOut } from 'lucide-react';
import { getMerchantProductPhoto } from '@/lib/product-assets';

import { counterDrinks as drinks, counterLink } from '@/lib/tasting-counter.mjs';

export default function TastingCounter({ published = [] }) {
  const [selected, setSelected] = useState(drinks[0]);
  const [closeUp, setCloseUp] = useState(false);
  const [failedPhotos, setFailedPhotos] = useState([]);
  const hasPhoto = !failedPhotos.includes(selected.slug);

  const destination = counterLink(selected, published);
  return (
    <section aria-label="Tasting counter" className="rounded-[1.75rem] bg-[#f4f1e6] p-3 text-[#152e24] shadow-xl shadow-black/20 sm:p-4">
      <div id="tasting-counter-photo" className="relative aspect-[5/4] overflow-hidden rounded-[1.25rem] bg-[#dce4cf] sm:aspect-square">
        {hasPhoto ? (
          <Image
            key={selected.slug}
            src={getMerchantProductPhoto(selected.slug)}
            alt={`${selected.name} bottle in its merchant photograph`}
            fill
            priority={selected === drinks[0]}
            sizes="(max-width: 640px) 92vw, (max-width: 1024px) 75vw, 42vw"
            className={`object-contain motion-safe:transition-transform motion-safe:duration-500 ${closeUp ? 'scale-125' : ''}`}
            onError={() => setFailedPhotos((previous) => [...previous, selected.slug])}
          />
        ) : (
          <p role="status" className="grid h-full place-content-center p-6 text-center">
            The photo couldn’t load. You can still see the drink details.
          </p>
        )}
        {hasPhoto && (
          <button
            type="button"
            aria-controls="tasting-counter-photo"
            aria-pressed={closeUp}
            onClick={() => setCloseUp(value => !value)}
            className="absolute bottom-3 right-3 flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-emerald-950 shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {closeUp ? <ZoomOut size={17} aria-hidden="true" /> : <ZoomIn size={17} aria-hidden="true" />}
            Look closer
          </button>
        )}
      </div>
      <div className="px-2 pb-2 pt-4">
        <h2 className="mb-2 text-sm font-semibold">Explore the tasting counter</h2>
        <div className="flex flex-wrap gap-2">
          {drinks.map(drink => (
            <button
              key={drink.slug}
              type="button"
              aria-pressed={drink === selected}
              onClick={() => {
                setSelected(drink);
                setCloseUp(false);
              }}
              className="min-h-11 rounded-full border border-emerald-900/30 px-4 text-sm font-semibold aria-pressed:border-emerald-950 aria-pressed:bg-emerald-950 aria-pressed:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {drink.sample && <span aria-label={drink.symbol + ' ' + drink.sample} className="mr-2 inline-flex items-center gap-1">
                <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M2 13C0 4 6 2 15 1c0 10-5 14-12 13l8-9Z"/></svg>{drink.sample}
              </span>}{drink.name}
            </button>
          ))}
        </div>
        <Link href={destination} className="mt-2 inline-flex min-h-11 items-center gap-2 font-semibold text-emerald-900 underline underline-offset-4">
          {destination === '/catalog' ? 'Check this week’s menu' : 'View ' + selected.name} <ArrowRight size={17} aria-hidden="true" />
        </Link>
        <noscript>
          <a href="/catalog" className="block min-h-11 underline">Check this week’s menu</a>
        </noscript>
      </div>
    </section>
  );
}
