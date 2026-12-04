export const dynamic = 'force-dynamic';

import CheckoutRoot from '@/components/checkout/CheckoutRoot';

export const metadata = {
  title: 'Checkout | Taste of Gratitude',
  description: 'Request eligible Georgia delivery, shipping or scheduled pickup. Pay through Square once Taste of Gratitude confirms your order.'
};

export default function CheckoutPage() {
  return <main id="checkout-main"><CheckoutRoot /></main>;
}
