export const dynamic = 'force-static';
export const revalidate = 300; // Revalidate every 5 minutes

export const metadata = {
  title: 'Taste of Gratitude | Fresh Georgia Drinks & Sea Moss',
  description: 'Small-batch lemonades, juices, and sea moss made with care in Atlanta. Ask about Serenbe pickup or Georgia delivery.',
  keywords: [
    'small-batch sea moss Atlanta',
    'Atlanta farmers market juices',
    'sea moss gel Atlanta',
    'fresh drinks Atlanta',
    'Taste of Gratitude preorder',
    'farmers market pickup Atlanta',
    'Taste of Gratitude events',
  ],
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: 'Taste of Gratitude | Fresh Drinks & Sea Moss in Atlanta',
    description: 'Small-batch drinks and sea moss, made with gratitude. Ask about Serenbe pickup and delivery in Georgia.',
    url: 'https://tasteofgratitude.shop',
    siteName: 'Taste of Gratitude',
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: 'Taste of Gratitude | Fresh Drinks & Sea Moss in Atlanta',
    description: 'Find fresh lemonades, juices, and sea moss. Ask about Serenbe pickup or Georgia delivery.',
  },
};

import { buildHomepageOrganizationSchema } from '@/seo/schemas';
import HomePageClient from '@/components/home/HomePageClient';

export default function HomePage() {
  return <HomePageClient organizationSchema={buildHomepageOrganizationSchema()} />;
}
