export const metadata = {
  title: 'Atlanta Market Pickup | Taste of Gratitude',
  description: 'Ask about the next market, our current selection and pickup details before you travel.',
  alternates: { canonical: '/markets' },
  openGraph: {
    title: 'Atlanta Market Pickup | Taste of Gratitude',
    description: 'Ask about market availability and confirm pickup before your visit.',
    url: 'https://tasteofgratitude.shop/markets',
    images: [{ url: '/images/gratog-bg.PNG', width: 1200, height: 630 }],
  },
};

export default function MarketsLayout({ children }) {
  return children;
}
