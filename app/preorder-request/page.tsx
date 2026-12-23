import { redirect } from 'next/navigation';

export default async function LegacyPreorderRequest({searchParams}: {
  searchParams: Promise<Record<string,string|string[]|undefined>>;
}) {
  const values=await searchParams;
  const query=new URLSearchParams();
  for (const key of ['product','market','marketId','marketLocationId','size','variant','variantLabel','variationId','variantId','variation','catalogObjectId','fulfillment','price','priceCents','seenCents']) {
    const value=values[key];
    if (Array.isArray(value)) redirect('/contact?request=product-size#send-message');
    if (typeof value==='string') query.set(key,value);
  }
  redirect(query.size ? '/order-request?'+query.toString() : '/order-request');
}
