export interface MarketPickupLocation {
  id: string;
  name: string;
  shortName: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  addressLine: string;
  dayOfWeek: number;
  hours: string;
  pickupDays: string;
  pickupStatus?: 'inquiry_only';
  preorderCutoff: string;
  description: string;
  parkingNotes: string;
  mapsUrl: string;
  isActive: boolean;
  featured: boolean;
  recurrence?: 'weekly' | 'first_third';
}

// Paused locations stay here with isActive: false so they can be restored later.
// Only Serenbe is publicly active as of November 4, 2026.
export const MARKETS: MarketPickupLocation[] = [
  {
    id: 'hapeville-hangar',
    name: 'Airport District Night Market at The Hangar',
    shortName: 'Hapeville',
    address: '3361 Dogwood Dr',
    city: 'Hapeville',
    state: 'GA',
    zip: '30354',
    addressLine: '3361 Dogwood Dr, Hapeville, GA 30354',
    dayOfWeek: 5,
    hours: '17:00-21:00',
    pickupDays: '1st & 3rd Friday night market pickup',
    preorderCutoff: 'For scheduled Friday markets, preorder by Thursday evening when ordering is open.',
    description: 'Find us at The Hangar for the Airport District Night Market on scheduled first and third Fridays. Stop by for fresh drinks, sea moss favorites, and pickup of confirmed preorders.',
    parkingNotes: 'Use The Hangar on-site parking and follow event/vendor parking guidance when posted.',
    mapsUrl: 'https://maps.google.com/?q=3361%20Dogwood%20Dr%2C%20Hapeville%2C%20GA%2030354',
    isActive: false,
    featured: true,
    recurrence: 'first_third',
  },
  {
    id: 'serenbe',
    // Listing the market does not guarantee an opening on any given Saturday.
    pickupStatus: 'inquiry_only',
    name: 'Serenbe Farmers Market',
    shortName: 'Serenbe',
    address: '10950 Hutcheson Ferry Rd',
    city: 'Chattahoochee Hills',
    state: 'GA',
    zip: '30268',
    addressLine: '10950 Hutcheson Ferry Rd, Chattahoochee Hills, GA 30268',
    dayOfWeek: 6,
    hours: '09:00-12:00',
    pickupDays: 'During market hours on confirmed dates',
    preorderCutoff: 'Ask us about the cutoff for the confirmed date.',
    description: 'Visit our Serenbe booth for small-batch lemonades, sea moss gels, refreshers, and a chance to explore new flavors.',
    parkingNotes: 'Follow posted Serenbe market parking signs and look for the Taste of Gratitude booth.',
    mapsUrl: 'https://maps.google.com/?q=10950%20Hutcheson%20Ferry%20Rd%2C%20Chattahoochee%20Hills%2C%20GA%2030268',
    isActive: true,
    featured: true,
  },
  {
    id: 'dunwoody',
    name: 'Dunwoody Farmers Market',
    shortName: 'Dunwoody',
    address: '4770 N Peachtree Rd',
    city: 'Dunwoody',
    state: 'GA',
    zip: '30338',
    addressLine: '4770 N Peachtree Rd, Dunwoody, GA 30338',
    dayOfWeek: 6,
    hours: '08:30-12:30',
    pickupDays: 'Saturday market pickup',
    preorderCutoff: 'Order earlier in the week for the best selection when preorders are available.',
    description: 'Find our booth in Dunwoody, explore the weekly menu, and pick up any preordered favorites.',
    parkingNotes: 'Use market-designated parking and check the weekly booth map when available.',
    mapsUrl: 'https://maps.google.com/?q=4770%20N%20Peachtree%20Rd%2C%20Dunwoody%2C%20GA%2030338',
    isActive: false,
    featured: true,
  },
];

export function getActiveMarketPickups() {
  return MARKETS.filter((market) => market.isActive);
}
