export const dynamic = 'force-dynamic';

import CatalogPageClient from '@/components/catalog/CatalogPageClient';
import { getStorefrontCatalogSnapshot } from '@/lib/storefront-products';

export const revalidate = 300;

export const metadata = {
  title: 'Shop Online in Georgia | Taste of Gratitude',
  description: 'Browse drinks and sea moss in Georgia. Send a request at no charge. We’ll confirm availability, delivery or pickup details and the total before payment.',
  alternates: { canonical: '/catalog' },
  openGraph: {
    title: 'Shop Taste of Gratitude Online in Georgia',
    description: 'Request drinks and sea moss in Georgia at no charge. We’ll confirm availability and the total before payment.',
    url: 'https://tasteofgratitude.shop/catalog',
    images: [{ url: '/images/gratog-bg.PNG', width: 1200, height: 630 }],
  },
};

async function getCatalogBootstrap() {
  const snapshot = await getStorefrontCatalogSnapshot({});

  return {
    products: snapshot.products,
    categories: snapshot.categories
  };
}

export default async function CatalogPage() {
  const { products, categories } = await getCatalogBootstrap();

  return (
    <main id="catalog-main">
      <CatalogPageClient
        initialProducts={products}
        initialCategories={categories}
      />
    </main>
  );
}
