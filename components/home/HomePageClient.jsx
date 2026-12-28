import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { JsonLd } from '@/components/JsonLd';
import styles from './storefront.module.css';

const paths = [
  {
    title: 'Georgia delivery',
    description: 'Share your address and preferred window. We’ll confirm availability and any fees.',
    href: '/order-request?fulfillment=delivery',
    action: 'Request delivery',
    id: 'delivery',
  },
  {
    title: 'Neighborhood pickup',
    description: 'Request a Monday pickup in the Browns Mill area. We’ll confirm the time and meeting spot.',
    href: '/order-request?fulfillment=pickup',
    action: 'Request pickup',
  },
  {
    title: 'Market pickup',
    description: 'Ask about Serenbe and confirm the date and availability before you travel.',
    href: '/markets',
    action: 'Check markets',
    id: 'markets',
  },
];

export default function HomePageClient({ organizationSchema }) {
  return (
    <main className={styles.storefront}>
      <JsonLd id="home-organization-schema" data={organizationSchema} />
      <div className={styles.hero}>
        <section className={styles.intro} aria-labelledby="home-heading">
          <p className={styles.kicker}>Taste of Gratitude · Atlanta, Georgia</p>
          <h1 id="home-heading">A fresh taste<br className={styles.desktopBreak} /> of Atlanta.</h1>
          <p>Small-batch lemonades, juices and sea moss. Find a flavor and tell us how you’d like to get it.</p>
          <div id="weekly-menu" className={styles.actions}>
            <Link className={styles.primary} href="/catalog">Explore the menu <ArrowRight size={18} aria-hidden="true" /></Link>
            <Link className={styles.textLink} href="/order-request#receipt">Check a request</Link>
          </div>
        </section>
        <div className={styles.portrait}>
          <Image src="/images/gratog-bg.PNG" alt="Taste of Gratitude brand portrait framed by fresh lemon slices"
            fill priority sizes="(min-width: 900px) 48vw, 100vw" />
        </div>
      </div>

      <section className={styles.fulfillment} aria-labelledby="fulfillment-heading">
        <div className={styles.sectionHeader}>
          <div>
            <p className={styles.kicker}>Ordering in Georgia</p>
            <h2 id="fulfillment-heading">How would you like it?</h2>
          </div>
          <p>Send a request for pickup or delivery. We’ll confirm your items and total before you decide. There’s no charge to ask.</p>
        </div>
        <ul className={styles.options}>
          {paths.map(({ id, title, description, href, action }) => (
            <li id={id} key={title}>
              <h3>{title}</h3>
              <p>{description}</p>
              <Link className={styles.textLink} href={href}>{action} <ArrowUpRight size={16} aria-hidden="true" /></Link>
            </li>
          ))}
        </ul>
      </section>

      <section id="events" className={styles.closing} aria-labelledby="closing-heading">
        <div>
          <h2 id="closing-heading">Meet Taste of Gratitude.</h2>
          <p>Get to know the business behind the batches, or find us at an upcoming event.</p>
        </div>
        <div className={styles.actions}>
          <Link className={styles.textLink} href="/about">Our story <ArrowRight size={16} aria-hidden="true" /></Link>
          <Link className={styles.textLink} href="/events">Events <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
      </section>
    </main>
  );
}
