'use client';

import { useState } from 'react';
import Image from 'next/image';
import { ZoomIn } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import ProductVisual from '@/components/ProductVisual';
import ProductViewer from '@/components/product3d/ProductViewer';
import { getProductModelStudy } from '@/lib/product-assets';

const sizes = '(max-width: 1023px) 94vw, 50vw';

export default function ProductGallery({ product, images }) {
  const [selectedImage, setSelectedImage] = useState(images[0]);
  const [failed, setFailed] = useState([]);
  const usable = images.filter((image) => !failed.includes(image));
  const current = usable.includes(selectedImage) ? selectedImage : usable[0];
  const model = getProductModelStudy(product.slug);
  const alt = product.imageAlt || product.name;

  const photo = (
    <div className="relative aspect-square overflow-hidden rounded-2xl border border-stone-200 bg-[#eeeede]">
      {current ? (
        <Dialog>
          <DialogTrigger asChild>
            <button type="button" aria-label={`Enlarge ${product.name} photo`} className="group absolute inset-0 h-full w-full focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4">
              <Image
                src={current}
                alt={alt}
                fill
                priority
                sizes={sizes}
                className="object-contain"
                onError={() => setFailed((previous) => [...previous, current])}
              />
              <span className="absolute bottom-3 right-3 grid size-11 place-items-center rounded-full bg-white text-emerald-950 shadow-sm">
                <ZoomIn size={20} aria-hidden="true" />
              </span>
            </button>
          </DialogTrigger>
          <DialogContent className="w-[min(96vw,44rem)] max-w-none gap-3 bg-[#fbfaf5] p-4 sm:p-6">
            <DialogTitle className="pr-8 font-serif text-2xl text-emerald-950">{product.name}</DialogTitle>
            <DialogDescription className="sr-only">Enlarged product photograph</DialogDescription>
            <div className="relative h-[min(65vh,37rem)]">
              <Image src={current} alt={alt} fill sizes="(max-width: 768px) 95vw, 640px" className="object-contain" unoptimized />
            </div>
          </DialogContent>
        </Dialog>
      ) : (
        <ProductVisual product={{ ...product, slug: undefined, imageStatus: 'missing' }} variant="detail" />
      )}
      {product.isPreorder && (
        <span className="pointer-events-none absolute left-4 top-4 rounded-full bg-white px-3 py-1 text-sm font-medium text-emerald-900 shadow-sm">
          Preorder
        </span>
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      {model ? <ProductViewer model={model} name={product.name}>{photo}</ProductViewer> : photo}
      {usable.length > 1 && (
        <div className="flex gap-2 overflow-x-auto p-1">
          {usable.map((image, index) => (
            <button
              key={image}
              type="button"
              onClick={() => setSelectedImage(image)}
              aria-label={`Show ${product.name} photo ${index + 1}`}
              aria-pressed={current === image}
              className="relative size-16 shrink-0 overflow-hidden rounded-lg border-2 border-stone-200 bg-[#eeeede] aria-pressed:border-emerald-800"
            >
              <Image src={image} alt="" fill sizes="64px" className="object-contain" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
