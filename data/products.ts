import { APPROVED_IMAGES, approvedCuratedImage, approvedLiveImage, approvedFallbackForProduct } from '@/lib/approved-product-images.mjs';
import { applyMerchantPrice } from '@/lib/merchant-pricing';
import { findUnapprovedCurrentMenuItem } from '@/lib/order-admission';

export type ProductCategory =
  | 'lemonades'
  | 'refreshers'
  | 'juices'
  | 'gels'
  | 'shots'
  | 'bundles'
  | 'inactive';

export type WeeklyStatus = 'active' | 'limited' | 'sold_out' | 'seasonal' | 'inactive';

export type InventoryStatus = 'in_stock' | 'limited' | 'sold_out' | 'preorder' | 'inactive';

export interface MarketProduct {
  id: string;
  slug: string;
  name: string;
  category: ProductCategory;
  weeklyStatus: WeeklyStatus;
  price: number;
  sizes: string[];
  ingredients: string[];
  shortDescription: string;
  fullDescription: string;
  flavorNotes: string;
  wellnessSupport: string[];
  recommendedUse: string;
  allergens: string[];
  pickupAvailability: string;
  shippingAvailability: string;
  inventoryStatus: InventoryStatus;
  featured: boolean;
  seasonal: boolean;
  image: string;
  seoTitle: string;
  seoDescription: string;
  activeWeeklyMenu: boolean;
  soldOut: boolean;
  preorderOnly: boolean;
  marketPickupOnly: boolean;
  squareProductUrl?: string;
  pairings?: string[];
  tags?: string[];
}

const FALLBACK_IMAGE = '/images/sea-moss-default.svg';

// Owner-selected seven-ingredient label. Keep this fallback independent of menu eligibility.
const PINEAPPLE_BASIL_IVORY = 'https://items-images-production.s3.us-west-2.amazonaws.com/files/d254d87636e1879520a69fd9f6d9234dab19e395/original.png';

function archivedProduct(slug: string, name: string, reason: string): MarketProduct {
  return {
    id: `${slug}-archived`,
    slug,
    name,
    category: 'inactive',
    weeklyStatus: 'inactive',
    price: 0,
    sizes: [],
    ingredients: [],
    shortDescription: 'Archived product history. Not part of the current Taste of Gratitude weekly market menu.',
    fullDescription: reason,
    flavorNotes: 'Archived.',
    wellnessSupport: [],
    recommendedUse: 'Not currently available.',
    allergens: [],
    pickupAvailability: 'Inactive.',
    shippingAvailability: 'Inactive.',
    inventoryStatus: 'inactive',
    featured: false,
    seasonal: false,
    image: slug === 'pineapple-basil' ? PINEAPPLE_BASIL_IVORY : FALLBACK_IMAGE,
    seoTitle: 'Archived Product | Taste of Gratitude',
    seoDescription: 'Archived Taste of Gratitude product.',
    activeWeeklyMenu: false,
    soldOut: true,
    preorderOnly: false,
    marketPickupOnly: false,
    tags: ['inactive', 'archived'],
  };
}

export const PRODUCTS: MarketProduct[] = [
  // Approved current drinks absent from the older curated data library.
  // These are catalog descriptions only; real sellable units require current
  // Square variation identity AND verified physical stock / approved capacity.
  {
    id: 'gracious-roots',
    slug: 'gracious-roots',
    name: 'Gracious Roots',
    category: 'lemonades',
    weeklyStatus: 'active',
    price: 11.99,
    sizes: ['16oz bottle'],
    ingredients: ['Beet', 'Apple', 'Lemon', 'Ginger', 'Parsley', 'Pineapple', 'Sea Moss Gel', 'Agave', 'Alkaline Water'],
    shortDescription: 'Beet, apple, pineapple, parsley, ginger, and lemon in a vibrant bottled lemonade.',
    fullDescription: 'A bright and earthy small-batch lemonade with beet, apple, pineapple, parsley, ginger, lemon, and our signature sea moss blend.',
    flavorNotes: 'Earthy beet, sweet apple and pineapple, fresh lemon, and ginger.',
    wellnessSupport: ['Fruity and earthy flavor', 'Fresh ginger', 'Chilled 16oz drink'],
    recommendedUse: 'Keep refrigerated and enjoy chilled.',
    allergens: [],
    pickupAvailability: 'Confirm the current batch and pickup window before ordering.',
    shippingAvailability: 'Georgia availability depends on verified fulfillment eligibility.',
    inventoryStatus: 'preorder',
    featured: true,
    seasonal: false,
    image: FALLBACK_IMAGE,
    seoTitle: 'Gracious Roots Beet Lemonade | Taste of Gratitude',
    seoDescription: 'Gracious Roots beet, apple, pineapple, and ginger lemonade. Confirm fresh-batch availability before ordering.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: false,
    marketPickupOnly: true,
    tags: ['beet', 'apple', 'pineapple', 'ginger', 'current-menu'],
  },
  {
    id: 'melon-rita',
    slug: 'melon-rita',
    name: 'Melon Rita',
    category: 'lemonades',
    weeklyStatus: 'limited',
    price: 11.99,
    sizes: ['16oz bottle'],
    ingredients: ['Melon', 'Watermelon', 'Strawberry', 'Celtic Sea Salt', 'Lemon', 'Ginger', 'Lime', 'Sea Moss Gel', 'Agave', 'Alkaline Water'],
    shortDescription: 'Limited melon, watermelon, strawberry, lemon, ginger, and lime lemonade.',
    fullDescription: 'A limited small-batch fruity lemonade combining melon, watermelon, strawberry, citrus, and warming ginger with a pinch of Celtic sea salt.',
    flavorNotes: 'Juicy melons and strawberry, bright lime, and a gentle ginger finish.',
    wellnessSupport: ['Juicy melon flavor', 'Bright citrus', 'Chilled 16oz drink'],
    recommendedUse: 'Keep refrigerated and enjoy chilled.',
    allergens: [],
    pickupAvailability: 'Limited batch; availability subject to real Square inventory and pickup confirmation.',
    shippingAvailability: 'Georgia availability depends on verified fulfillment eligibility.',
    inventoryStatus: 'limited',
    featured: true,
    seasonal: true,
    image: FALLBACK_IMAGE,
    seoTitle: 'Melon Rita Lemonade | Taste of Gratitude',
    seoDescription: 'Melon Rita limited melon, watermelon, strawberry, and lime lemonade for Atlanta markets.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: false,
    marketPickupOnly: true,
    tags: ['melon', 'watermelon', 'strawberry', 'lime', 'current-menu'],
  },
  {
    id: 'passion-guava-pineapple',
    slug: 'passion-guava-pineapple',
    name: 'Passion Guava Pineapple Lemonade',
    category: 'lemonades',
    weeklyStatus: 'active',
    price: 11.99,
    sizes: ['16oz bottle'],
    // Owner confirmed: no sea moss and NO ginger in this flavor.
    ingredients: ['Passion Fruit', 'Guava', 'Pineapple', 'Lemon', 'Agave', 'Alkaline Water'],
    shortDescription: 'Tropical passion fruit, guava, pineapple, and lemon in a refreshing bottled lemonade.',
    fullDescription: 'A bright, tropical lemonade with passion fruit, guava, pineapple, lemon, agave, and alkaline water. This flavor contains no sea moss and no ginger.',
    flavorNotes: 'Tropical passion fruit and guava balanced with pineapple and fresh lemon.',
    wellnessSupport: ['Tropical fruit flavor', 'Bright lemon finish', 'Chilled 16oz drink'],
    recommendedUse: 'Keep refrigerated and enjoy chilled.',
    allergens: [],
    pickupAvailability: 'Confirm the current batch and pickup window before ordering.',
    shippingAvailability: 'Georgia availability depends on verified fulfillment eligibility.',
    inventoryStatus: 'preorder',
    featured: true,
    seasonal: false,
    image: FALLBACK_IMAGE,
    seoTitle: 'Passion Guava Pineapple Lemonade | Taste of Gratitude',
    seoDescription: 'Passion fruit, guava, pineapple, and lemon bottled lemonade, without ginger or sea moss.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: false,
    marketPickupOnly: true,
    tags: ['passion-fruit', 'guava', 'pineapple', 'lemon', 'current-menu'],
  },
  {
    id: 'kissed-by-gods',
    slug: 'kissed-by-gods',
    name: 'Kissed by Gods',
    category: 'lemonades',
    weeklyStatus: 'active',
    price: 11.99,
    sizes: ['16oz bottle'],
    ingredients: ['Basil', 'Chlorophyll', 'Ginger', 'Lemon', 'Sea Moss', 'Agave', 'Alkaline Water'],
    shortDescription: 'A bright green lemonade with basil, ginger, lemon, chlorophyll, and sea moss.',
    fullDescription: 'Kissed by Gods is the green drink customers ask about first at the market: herbaceous basil, zesty lemon, warming ginger, chlorophyll, and sea moss blended into a crisp lemonade that feels clean without tasting grassy.',
    flavorNotes: 'Fresh basil up front, bright lemon in the middle, and a gentle ginger finish.',
    wellnessSupport: ['Basil-forward flavor', 'Bright lemonade', 'Ginger finish', 'Chilled drink'],
    recommendedUse: 'Sip chilled in the morning, after a walk, or as your first green drink of the week.',
    allergens: [],
    pickupAvailability: 'Prepared for weekly Atlanta-area market pickup while batches last.',
    shippingAvailability: 'Local pickup recommended; shipping eligibility is confirmed at checkout.',
    inventoryStatus: 'limited',
    featured: true,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/FCXGGWWNRAR3ROIOPDBIO6M4.jpeg',
    seoTitle: 'Kissed by Gods Green Sea Moss Lemonade | Taste of Gratitude',
    seoDescription: 'Shop Kissed by Gods, a basil, chlorophyll, ginger, lemon, and sea moss lemonade made fresh for Atlanta farmers market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=kissed-by-gods',
    pairings: ['grateful-greens-gel', 'spicy-bloom'],
    tags: ['best-seller', 'green', 'basil', 'lemonade'],
  },
  {
    id: 'supplemint',
    slug: 'supplemint',
    name: 'Supplemint',
    category: 'lemonades',
    weeklyStatus: 'active',
    price: 11.99,
    sizes: ['16oz bottle'],
    ingredients: ['Mint', 'Ginger', 'Sea Moss', 'Agave', 'Alkaline Water'],
    shortDescription: 'Cool mint, ginger, sea moss, agave, and alkaline water in a crisp weekly lemonade.',
    fullDescription: 'Supplemint is a cooling lemonade with mint for a clean finish, ginger for a little spark, agave for balance, and sea moss blended throughout.',
    flavorNotes: 'Cooling mint, lightly sweet agave, and a clean ginger finish.',
    wellnessSupport: ['Cooling mint', 'Ginger finish', 'Light sweetness', 'Chilled drink'],
    recommendedUse: 'Drink chilled after a meal, during a hot market day, or anytime you want a minty lemonade.',
    allergens: [],
    pickupAvailability: 'Prepared for weekly market preorder and Saturday pickup.',
    shippingAvailability: 'Local pickup recommended; shipping eligibility is confirmed at checkout.',
    inventoryStatus: 'in_stock',
    featured: true,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/I47GEZOG7LWKFK5THGLJVCFP.jpeg',
    seoTitle: 'Supplemint Mint Ginger Sea Moss Lemonade | Taste of Gratitude',
    seoDescription: 'Supplemint blends mint, ginger, agave, and sea moss into a cooling lemonade for Atlanta market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=supplemint',
    pairings: ['healing-harmony-gel', 'grateful-defense'],
    tags: ['best-seller', 'mint', 'ginger', 'digestion'],
  },
  {
    id: 'strawberry-bliss',
    slug: 'strawberry-bliss',
    name: 'Strawberry Bliss',
    category: 'lemonades',
    weeklyStatus: 'active',
    price: 11.99,
    sizes: ['16oz bottle'],
    ingredients: ['Strawberry', 'Lemon', 'Ginger', 'Sea Moss', 'Agave', 'Alkaline Water'],
    shortDescription: 'A strawberry ginger lemonade with sea moss and a bright market-fresh finish.',
    fullDescription: 'Strawberry Bliss is the approachable crowd favorite: juicy strawberry, tart lemon, warming ginger, agave, and sea moss. It is easy for first-timers and familiar enough to become a weekly reorder.',
    flavorNotes: 'Juicy strawberry, tart lemonade, and soft ginger warmth.',
    wellnessSupport: ['First-time sea moss option', 'Strawberry flavor', 'Soft ginger', 'Sweet-tart lemonade'],
    recommendedUse: 'Start here if you are new to sea moss drinks or want a fruit-forward bottle for pickup.',
    allergens: [],
    pickupAvailability: 'Prepared for weekly market preorder and limited walk-up availability.',
    shippingAvailability: 'Local pickup recommended; shipping eligibility is confirmed at checkout.',
    inventoryStatus: 'limited',
    featured: true,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/JNDX77PLQHLNWEZBUMELFA2P.jpeg',
    seoTitle: 'Strawberry Bliss Sea Moss Lemonade | Taste of Gratitude',
    seoDescription: 'Shop Strawberry Bliss, a strawberry, lemon, ginger, and sea moss lemonade made fresh for weekly Atlanta market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=strawberry-bliss',
    pairings: ['elderberry-apple-gel', 'spicy-bloom'],
    tags: ['best-seller', 'strawberry', 'first-timer', 'lemonade'],
  },
  {
    id: 'black-minerals',
    slug: 'black-minerals',
    name: 'Black Minerals',
    category: 'lemonades',
    weeklyStatus: 'active',
    price: 12,
    sizes: ['16oz bottle'],
    ingredients: ['Lemon', 'Ginger', 'Sea Moss', 'Trace Mineral Blend', 'Agave', 'Alkaline Water'],
    shortDescription: 'A dark lemon and ginger drink with sea moss and a trace mineral blend.',
    fullDescription: 'Black Minerals is the bold one in the cooler: lemon, ginger, sea moss, alkaline water, and a trace mineral blend for customers who prefer a less-sweet drink.',
    flavorNotes: 'Bold mineral body, bright lemon, and warming ginger.',
    wellnessSupport: ['Bold flavor', 'Less-sweet option', 'Bright lemon', 'Ginger finish'],
    recommendedUse: 'Choose Black Minerals when you want a bolder bottle before work, after movement, or with your weekly gel.',
    allergens: [],
    pickupAvailability: 'Prepared for weekly market pickup while batches last.',
    shippingAvailability: 'Local pickup recommended; shipping eligibility is confirmed at checkout.',
    inventoryStatus: 'limited',
    featured: true,
    seasonal: false,
    image: '/images/sea-moss-default.jpg', // TODO: replace with real product photo
    seoTitle: 'Black Minerals Sea Moss Lemonade | Taste of Gratitude',
    seoDescription: 'Shop Black Minerals, a bold lemon, ginger, sea moss, and trace mineral lemonade for Atlanta farmers market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    pairings: ['grateful-greens-gel', 'grateful-defense'],
    tags: ['best-seller', 'lemon', 'ginger', 'less-sweet'],
  },
  {
    id: 'calm-waters',
    slug: 'calm-waters',
    name: 'Calm Waters',
    category: 'lemonades',
    weeklyStatus: 'limited',
    price: 11.99,
    sizes: ['16oz bottle'],
    ingredients: ['Blue Spirulina', 'Lemon', 'Ashwagandha', 'Celtic Salt', 'Agave'],
    shortDescription: 'Blue spirulina, lemon, ashwagandha, Celtic salt, and agave in a bright botanical lemonade.',
    fullDescription: 'Calm Waters brings together blue spirulina, lemon, ashwagandha, Celtic salt, and agave. Served chilled as a gently sweet, citrus-forward botanical drink.',
    flavorNotes: 'Bright lemon, gentle sweetness, and a light mineral finish.',
    wellnessSupport: ['Bright citrus', 'Botanical flavor', 'Light mineral notes', 'Chilled drink'],
    recommendedUse: 'Sip chilled during the afternoon or pair it with a gel for a cool, lightly sweet combination.',
    allergens: [],
    pickupAvailability: 'Limited weekly market batch; preorder is recommended.',
    shippingAvailability: 'Local pickup recommended; shipping eligibility is confirmed at checkout.',
    inventoryStatus: 'limited',
    featured: false,
    seasonal: false,
    image: '/images/sea-moss-default.jpg', // TODO: replace with real product photo
    seoTitle: 'Calm Waters Blue Spirulina Lemonade | Taste of Gratitude',
    seoDescription: 'Calm Waters is made with blue spirulina, lemon, ashwagandha, Celtic salt, and agave. Georgia market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    pairings: ['blue-lotus-gel', 'strawberry-rose-ginger'],
    tags: ['blue-spirulina', 'ashwagandha', 'lemon', 'lemonade'],
  },
  {
    id: 'peach-lemonade',
    slug: 'peach-lemonade',
    name: 'Peach Lemonade',
    category: 'lemonades',
    weeklyStatus: 'active',
    price: 11,
    sizes: ['16oz bottle'],
    ingredients: ['Peach', 'Lemon', 'Ginger', 'Sea Moss', 'Agave', 'Alkaline Water'],
    shortDescription: 'Georgia peach, lemon, ginger, sea moss, and agave in a seasonal lemonade.',
    fullDescription: 'Peach Lemonade brings the farmers market feeling into a bottle: ripe peach, tart lemon, ginger, sea moss, and agave. It is seasonal, sunny, and made for repeat weekly pickup.',
    flavorNotes: 'Ripe peach, tart lemon, and a smooth ginger finish.',
    wellnessSupport: ['Seasonal peach', 'Tart lemon', 'Ginger finish'],
    recommendedUse: 'Drink cold at lunch, after market pickup, or as an easy first bottle for peach lovers.',
    allergens: [],
    pickupAvailability: 'Seasonal weekly batch while peaches are on the menu.',
    shippingAvailability: 'Local pickup recommended; shipping eligibility is confirmed at checkout.',
    inventoryStatus: 'in_stock',
    featured: false,
    seasonal: true,
    image: FALLBACK_IMAGE,
    seoTitle: 'Peach Sea Moss Lemonade | Taste of Gratitude',
    seoDescription: 'Peach Lemonade blends peach, lemon, ginger, sea moss, and agave for weekly Atlanta farmers market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    pairings: ['golden-glow-gel', 'spicy-bloom'],
    tags: ['peach', 'seasonal', 'lemonade'],
  },
  {
    id: 'peach-refresher',
    slug: 'peach-refresher',
    name: 'Peach Refresher',
    category: 'refreshers',
    weeklyStatus: 'active',
    price: 9,
    sizes: ['16oz bottle'],
    ingredients: ['Peach', 'Cucumber', 'Mint', 'Lime', 'Agave', 'Alkaline Water'],
    shortDescription: 'A lighter peach cucumber mint refresher for hot market days.',
    fullDescription: 'Peach Refresher is lighter than lemonade: peach, cucumber, mint, lime, agave, and alkaline water. It is a simple grab-and-go option for customers who want a light fruit drink.',
    flavorNotes: 'Juicy peach, crisp cucumber, cool mint, and lime brightness.',
    wellnessSupport: ['Light refreshment', 'Peach flavor', 'Cooling mint'],
    recommendedUse: 'Choose this when you want a lighter bottle for walking the market or pairing with a gel.',
    allergens: [],
    pickupAvailability: 'Prepared for weekly market pickup while seasonal fruit is available.',
    shippingAvailability: 'Local pickup only for best freshness.',
    inventoryStatus: 'in_stock',
    featured: false,
    seasonal: true,
    image: '/images/sea-moss-default.jpg', // TODO: replace with real product photo
    seoTitle: 'Peach Refresher | Taste of Gratitude',
    seoDescription: 'A peach, cucumber, mint, and lime refresher made in small batches for Atlanta market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    pairings: ['blue-lotus-gel', 'strawberry-bliss'],
    tags: ['peach', 'refresher', 'cucumber'],
  },
  {
    id: 'peach-sea-moss-fizz',
    slug: 'peach-sea-moss-fizz',
    name: 'Peach Sea Moss Fizz',
    category: 'refreshers',
    weeklyStatus: 'limited',
    price: 10,
    sizes: ['16oz bottle'],
    ingredients: ['Peach', 'Lemon', 'Sea Moss', 'Agave', 'Sparkling Water'],
    shortDescription: 'A sparkling peach sea moss refresher with lemon and agave.',
    fullDescription: 'Peach Sea Moss Fizz is the celebratory bottle: sparkling water, peach, lemon, agave, and sea moss. It gives customers a lighter fizzy path into sea moss without feeling like a supplement.',
    flavorNotes: 'Sparkling peach, citrus lift, and a soft mineral finish.',
    wellnessSupport: ['Sparkling peach', 'Sea moss first-timer option', 'Light refreshment'],
    recommendedUse: 'Sip cold at the market or pair it with your favorite gel on the weekend.',
    allergens: [],
    pickupAvailability: 'Limited market-only batch; preorder is recommended.',
    shippingAvailability: 'Market pickup only due to carbonation and freshness.',
    inventoryStatus: 'limited',
    featured: false,
    seasonal: true,
    image: FALLBACK_IMAGE,
    seoTitle: 'Peach Sea Moss Fizz | Taste of Gratitude',
    seoDescription: 'A sparkling peach, lemon, agave, and sea moss refresher made for weekly Atlanta farmers market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    pairings: ['floral-tide-gel', 'spicy-bloom'],
    tags: ['peach', 'sparkling', 'refresher', 'sea-moss'],
  },
  {
    id: 'strawberry-rose-ginger',
    slug: 'strawberry-rose-ginger',
    name: 'Strawberry Rose Ginger',
    category: 'refreshers',
    weeklyStatus: 'active',
    price: 9,
    sizes: ['16oz bottle'],
    ingredients: ['Strawberry', 'Rose', 'Ginger', 'Lime', 'Agave', 'Alkaline Water'],
    shortDescription: 'A floral strawberry refresher with rose, ginger, lime, and agave.',
    fullDescription: 'Strawberry Rose Ginger is a soft floral refresher with enough ginger to keep it grounded. Strawberry and rose make it elegant; lime and ginger keep it bright for market-day sipping.',
    flavorNotes: 'Fresh strawberry, delicate rose, lime brightness, and ginger warmth.',
    wellnessSupport: ['Floral fruit flavor', 'Ginger finish', 'Light refreshment'],
    recommendedUse: 'Pick this if you like floral fruit drinks or want a lighter option next to a gel.',
    allergens: [],
    pickupAvailability: 'Prepared for weekly market pickup while batches last.',
    shippingAvailability: 'Local pickup only for best freshness.',
    inventoryStatus: 'in_stock',
    featured: false,
    seasonal: false,
    image: '/images/sea-moss-default.jpg', // TODO: replace with real product photo
    seoTitle: 'Strawberry Rose Ginger Refresher | Taste of Gratitude',
    seoDescription: 'A strawberry, rose, ginger, and lime refresher made in small batches for Atlanta pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    pairings: ['floral-tide-gel', 'calm-waters'],
    tags: ['strawberry', 'rose', 'ginger', 'refresher'],
  },
  {
    id: 'cucumber-mint-ginger',
    slug: 'cucumber-mint-ginger',
    name: 'Cucumber Mint Ginger',
    category: 'refreshers',
    weeklyStatus: 'active',
    price: 9,
    sizes: ['16oz bottle'],
    ingredients: ['Cucumber', 'Mint', 'Ginger', 'Lime', 'Agave', 'Alkaline Water'],
    shortDescription: 'Cucumber, mint, ginger, and lime in a clean market refresher.',
    fullDescription: 'Cucumber Mint Ginger is the crispest refresher in the lineup. It is cool, bright, lightly sweet, and easy to drink when you want a lighter fruit profile.',
    flavorNotes: 'Cucumber crispness, mint chill, lime brightness, and a ginger finish.',
    wellnessSupport: ['Crisp cucumber', 'Cooling mint', 'Low-sweet option'],
    recommendedUse: 'Sip chilled after lunch, during market walks, or whenever you want a low-sweet refresher.',
    allergens: [],
    pickupAvailability: 'Prepared for weekly market pickup while batches last.',
    shippingAvailability: 'Local pickup only for best freshness.',
    inventoryStatus: 'in_stock',
    featured: false,
    seasonal: false,
    image: FALLBACK_IMAGE,
    seoTitle: 'Cucumber Mint Ginger Refresher | Taste of Gratitude',
    seoDescription: 'A cucumber, mint, ginger, and lime refresher made fresh for weekly Atlanta market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    pairings: ['supplemint', 'blue-lotus-gel'],
    tags: ['cucumber', 'mint', 'ginger', 'refresher'],
  },
  {
    id: 'electric-melon',
    slug: 'electric-melon',
    name: 'Electric Melon',
    category: 'refreshers',
    weeklyStatus: 'limited',
    price: 10,
    sizes: ['16oz bottle'],
    ingredients: ['Watermelon', 'Lime', 'Mint', 'Ginger', 'Sea Moss', 'Agave', 'Alkaline Water'],
    shortDescription: 'Watermelon, lime, mint, ginger, and sea moss in a bright refresher.',
    fullDescription: 'Electric Melon is made for heat, color, and movement: watermelon, lime, mint, ginger, sea moss, and agave. It is seasonal, vibrant, and intentionally limited.',
    flavorNotes: 'Juicy melon, sharp lime, cool mint, and a light ginger spark.',
    wellnessSupport: ['Watermelon flavor', 'Bright lime', 'Cooling mint'],
    recommendedUse: 'Choose it for hot market days, workouts, or a colorful first sea moss refresher.',
    allergens: [],
    pickupAvailability: 'Limited weekly batch; preorder is recommended.',
    shippingAvailability: 'Local pickup only for best freshness.',
    inventoryStatus: 'limited',
    featured: false,
    seasonal: true,
    image: '/images/sea-moss-default.jpg', // TODO: replace with real product photo
    seoTitle: 'Electric Melon Sea Moss Refresher | Taste of Gratitude',
    seoDescription: 'Electric Melon blends watermelon, lime, mint, ginger, and sea moss for weekly Atlanta pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    pairings: ['golden-glow-gel', 'spicy-bloom'],
    tags: ['melon', 'seasonal', 'sea-moss', 'refresher'],
  },
  {
    id: 'vitamin-sea',
    slug: 'vitamin-sea',
    name: 'Vitamin Sea',
    category: 'refreshers',
    weeklyStatus: 'seasonal',
    price: 10,
    sizes: ['16oz bottle'],
    ingredients: ['Orange', 'Pineapple', 'Lemon', 'Ginger', 'Sea Moss', 'Agave', 'Alkaline Water'],
    shortDescription: 'A citrus-pineapple sea moss refresher preserved as a seasonal menu item.',
    fullDescription: 'Vitamin Sea is a citrus-forward refresher built around orange, pineapple, lemon, ginger, sea moss, and agave. It is kept in the product library for seasonal menu drops instead of being treated as always available.',
    flavorNotes: 'Orange brightness, pineapple sweetness, lemon tartness, and ginger lift.',
    wellnessSupport: ['Seasonal citrus', 'Pineapple flavor', 'Ginger finish'],
    recommendedUse: 'Watch for Vitamin Sea on seasonal menu weeks or ask at the market when citrus is featured.',
    allergens: [],
    pickupAvailability: 'Seasonal only; not always on the active weekly menu.',
    shippingAvailability: 'Local pickup recommended when active.',
    inventoryStatus: 'preorder',
    featured: false,
    seasonal: true,
    image: FALLBACK_IMAGE,
    seoTitle: 'Vitamin Sea Seasonal Sea Moss Refresher | Taste of Gratitude',
    seoDescription: 'Vitamin Sea is a seasonal citrus pineapple sea moss refresher from Taste of Gratitude.',
    activeWeeklyMenu: false,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    pairings: ['golden-glow-gel', 'grateful-defense'],
    tags: ['seasonal', 'citrus', 'sea-moss'],
  },
  {
    id: 'blue-lotus-gel',
    slug: 'blue-lotus-gel',
    name: 'Blue Lotus Gel',
    category: 'gels',
    weeklyStatus: 'active',
    price: 36,
    sizes: ['16oz jar'],
    ingredients: ['Sea Moss', 'Blue Spirulina', 'Blue Lotus', 'Ashwagandha', 'Maca Root', 'Ginger', 'Agave', 'Alkaline Water'],
    shortDescription: 'A blue sea moss gel with blue spirulina, blue lotus, ginger, agave, and root ingredients.',
    fullDescription: 'Blue Lotus Gel is a colorful sea moss jar. Blue spirulina brings the color, blue lotus and root ingredients add earthy notes, and ginger and agave balance each spoonful.',
    flavorNotes: 'Earthy-blue, lightly sweet, ginger-warm, and smooth.',
    wellnessSupport: ['Earthy flavor', 'Light sweetness', 'Ginger warmth', 'Blue color'],
    recommendedUse: 'Use 1–2 tablespoons in tea or smoothies, or enjoy it as a chilled spoonful.',
    allergens: [],
    pickupAvailability: 'Prepared in small weekly gel batches; preorder recommended.',
    shippingAvailability: 'Shipping may be available when cold-pack logistics are active; checkout confirms eligibility.',
    inventoryStatus: 'limited',
    featured: true,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/5ICW6ZAQAEH3PGEZBWBDXFRQ.jpeg',
    seoTitle: 'Blue Lotus Sea Moss Gel | Taste of Gratitude',
    seoDescription: 'Blue Lotus Gel is a small-batch sea moss gel with blue spirulina, blue lotus, ginger, and agave.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: false,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=blue-lotus',
    pairings: ['calm-waters', 'cucumber-mint-ginger'],
    tags: ['gel', 'blue-lotus', 'calm', 'botanical'],
  },
  {
    id: 'grateful-greens-gel',
    slug: 'grateful-greens-gel',
    name: 'Grateful Greens Gel',
    category: 'gels',
    weeklyStatus: 'active',
    price: 35,
    sizes: ['16oz jar'],
    ingredients: ['Sea Moss', 'Holy Basil', 'Spirulina', 'Chlorophyll', 'Chlorella', 'Local Honey', 'Alkaline Water'],
    shortDescription: 'A green sea moss gel with spirulina, chlorophyll, chlorella, holy basil, and honey.',
    fullDescription: 'Grateful Greens Gel combines sea moss, spirulina, chlorophyll, chlorella, holy basil, and local honey in an earthy-sweet gel that pairs well with smoothies and green drinks.',
    flavorNotes: 'Earthy greens, light honey sweetness, and a smooth mineral finish.',
    wellnessSupport: ['Earthy greens', 'Honey sweetness', 'Smoothie pairing', 'Chilled spoonful'],
    recommendedUse: 'Blend into smoothies or take 1–2 tablespoons chilled with a green drink like Kissed by Gods.',
    allergens: ['Local honey'],
    pickupAvailability: 'Prepared in weekly gel batches; preorder recommended.',
    shippingAvailability: 'Shipping may be available when cold-pack logistics are active; checkout confirms eligibility.',
    inventoryStatus: 'limited',
    featured: true,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/WZXG7JSUC2EYTSTJLERXRSYL.jpeg',
    seoTitle: 'Grateful Greens Sea Moss Gel | Taste of Gratitude',
    seoDescription: 'Grateful Greens Gel blends sea moss, spirulina, chlorophyll, chlorella, holy basil, and local honey for weekly pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: false,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=grateful-greens',
    pairings: ['kissed-by-gods', 'black-minerals', 'grateful-defense'],
    tags: ['gel', 'greens', 'spirulina', 'honey'],
  },
  {
    id: 'healing-harmony-gel',
    slug: 'healing-harmony-gel',
    name: 'Soursop Spice Sea Moss Gel',
    category: 'gels',
    weeklyStatus: 'active',
    price: 35,
    sizes: ['16oz jar'],
    ingredients: ['Sea Moss', 'Soursop', 'Cinnamon', 'Star Anise', 'Alkaline Water'],
    shortDescription: 'A warm-spiced soursop sea moss gel with cinnamon and star anise.',
    fullDescription: 'Soursop Spice Sea Moss Gel is a warm, aromatic jar with soursop, cinnamon, star anise, sea moss, and alkaline water. It is comforting without being heavy and mixes easily into teas and smoothies.',
    flavorNotes: 'Creamy soursop, warm cinnamon, aromatic anise, and a smooth finish.',
    wellnessSupport: ['Warm-spice flavor', 'Creamy soursop', 'Daily spoonful'],
    recommendedUse: 'Add 1–2 tablespoons to tea, smoothies, oats, or take chilled when you want a cozy gel.',
    allergens: [],
    pickupAvailability: 'Prepared in weekly gel batches; preorder recommended.',
    shippingAvailability: 'Shipping may be available when cold-pack logistics are active; checkout confirms eligibility.',
    inventoryStatus: 'in_stock',
    featured: true,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/ZHB653PNM4Q6HSEPML2YQRPP.jpeg',
    seoTitle: 'Soursop Spice Sea Moss Gel | Taste of Gratitude',
    seoDescription: 'Soursop Spice Sea Moss Gel blends sea moss, soursop, cinnamon, and star anise in a warm-spiced jar for Atlanta pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: false,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=healing-harmony-gel',
    pairings: ['supplemint', 'grateful-defense'],
    tags: ['gel', 'soursop', 'warm-spice', 'evening'],
  },
  {
    id: 'elderberry-apple-gel',
    slug: 'elderberry-apple-gel',
    name: 'Elderberry Apple Gel',
    category: 'gels',
    weeklyStatus: 'active',
    price: 36,
    sizes: ['16oz jar'],
    ingredients: ['Sea Moss', 'Elderberry', 'Apple', 'Ginger', 'Lemon', 'Alkaline Water'],
    shortDescription: 'Elderberry, apple, ginger, lemon, and sea moss in a fruit-forward gel.',
    fullDescription: 'Elderberry Apple Gel is a fruit-forward jar. Elderberry and apple make it familiar, ginger and lemon keep it bright, and sea moss gives the blend its gel texture.',
    flavorNotes: 'Deep berry, apple sweetness, lemon brightness, and ginger warmth.',
    wellnessSupport: ['Fruit-forward flavor', 'Apple sweetness', 'Ginger finish'],
    recommendedUse: 'Take chilled by the spoonful or blend into smoothies when you want a berry-forward gel.',
    allergens: [],
    pickupAvailability: 'Prepared in weekly gel batches; preorder recommended.',
    shippingAvailability: 'Shipping may be available when cold-pack logistics are active; checkout confirms eligibility.',
    inventoryStatus: 'in_stock',
    featured: false,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/CPFQJP5N2DGVL5US32BI5WFV.jpeg',
    seoTitle: 'Elderberry Apple Sea Moss Gel | Taste of Gratitude',
    seoDescription: 'Elderberry Apple Gel combines sea moss, elderberry, apple, ginger, and lemon for weekly Atlanta market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: false,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=elderberry-apple-gel',
    pairings: ['strawberry-bliss', 'grateful-defense'],
    tags: ['gel', 'elderberry', 'apple', 'routine'],
  },
  {
    id: 'golden-glow-gel',
    slug: 'golden-glow-gel',
    name: 'Golden Glow Gel',
    category: 'gels',
    weeklyStatus: 'active',
    price: 36,
    sizes: ['2oz sample', '16oz jar'],
    ingredients: ['Sea Moss', 'Pineapple', 'Orange', 'Turmeric', 'Ginger', 'Local Honey', 'Alkaline Water'],
    shortDescription: 'Pineapple, orange, turmeric, ginger, honey, and sea moss in a golden gel.',
    fullDescription: 'Golden Glow Gel is a bright turmeric-ginger jar. Pineapple and orange keep it sunny, turmeric and ginger bring warmth, and local honey rounds it out.',
    flavorNotes: 'Tropical citrus, turmeric warmth, ginger lift, and honey sweetness.',
    wellnessSupport: ['Tropical citrus', 'Turmeric warmth', 'Ginger finish', 'Honey sweetness'],
    recommendedUse: 'Blend into smoothies, take chilled before the day starts, or pair with peach or melon drinks.',
    allergens: ['Local honey'],
    pickupAvailability: 'Prepared in weekly gel batches; preorder recommended.',
    shippingAvailability: 'Shipping may be available when cold-pack logistics are active; checkout confirms eligibility.',
    inventoryStatus: 'limited',
    featured: true,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/IB23YBEFP6SBAIOEWT4L5ARY.jpeg',
    seoTitle: 'Golden Glow Turmeric Ginger Sea Moss Gel | Taste of Gratitude',
    seoDescription: 'Golden Glow Gel blends sea moss, pineapple, orange, turmeric, ginger, and local honey for weekly pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: false,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=golden-glow-gel',
    pairings: ['peach-lemonade', 'electric-melon', 'spicy-bloom'],
    tags: ['gel', 'turmeric', 'ginger', 'tropical-citrus'],
  },
  {
    id: 'floral-tide-gel',
    slug: 'floral-tide-gel',
    name: 'Floral Tide Gel',
    category: 'gels',
    weeklyStatus: 'active',
    price: 36,
    sizes: ['2oz sample', '16oz jar'],
    ingredients: ['Sea Moss', 'Hibiscus', 'Cranberry', 'Pineapple', 'Orange', 'Turmeric', 'Ginger', 'Lemon', 'Agave', 'Bee Pollen', 'Alkaline Water'],
    shortDescription: 'A hibiscus-cranberry sea moss gel with citrus, ginger, turmeric, and bee pollen.',
    fullDescription: 'Floral Tide Gel is the bold floral jar: hibiscus, cranberry, pineapple, orange, lemon, turmeric, ginger, agave, bee pollen, and sea moss. It is tart, colorful, and made for customers who like layered flavor.',
    flavorNotes: 'Tart hibiscus, cranberry depth, citrus brightness, and ginger warmth.',
    wellnessSupport: ['Tart hibiscus', 'Cranberry flavor', 'Citrus brightness', 'Ginger warmth'],
    recommendedUse: 'Take chilled, blend into berry smoothies, or pair with Strawberry Rose Ginger for a floral combination.',
    allergens: ['Bee pollen'],
    pickupAvailability: 'Prepared in weekly gel batches; preorder recommended.',
    shippingAvailability: 'Shipping may be available when cold-pack logistics are active; checkout confirms eligibility.',
    inventoryStatus: 'limited',
    featured: false,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/BCT7OKTLSDWU3WW7P45AOHVK.jpeg',
    seoTitle: 'Floral Tide Hibiscus Sea Moss Gel | Taste of Gratitude',
    seoDescription: 'Floral Tide Gel is a hibiscus, cranberry, citrus, ginger, turmeric, bee pollen, and sea moss gel for weekly pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: false,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=floral-tide',
    pairings: ['strawberry-rose-ginger', 'peach-sea-moss-fizz'],
    tags: ['gel', 'hibiscus', 'floral', 'cranberry'],
  },
  {
    id: 'spicy-bloom',
    slug: 'spicy-bloom',
    name: 'Spicy Bloom',
    category: 'shots',
    weeklyStatus: 'active',
    price: 5,
    sizes: ['2oz shot'],
    ingredients: ['Hibiscus', 'Pineapple', 'Orange', 'Cranberry', 'Lemon', 'Jalapeño', 'Sea Moss', 'Agave', 'Alkaline Water'],
    shortDescription: 'A tart floral shot with jalapeño heat, citrus, cranberry, hibiscus, and sea moss.',
    fullDescription: 'Spicy Bloom is the quick market wake-up: tart hibiscus and cranberry, tropical pineapple and orange, lemon, jalapeño heat, agave, and sea moss. It is small but memorable.',
    flavorNotes: 'Tart floral fruit with a jalapeño finish.',
    wellnessSupport: ['Tart floral fruit', 'Jalapeño heat', 'Citrus finish'],
    recommendedUse: 'Take chilled as a 2oz shot before a busy day or pair it with a sweeter lemonade.',
    allergens: [],
    pickupAvailability: 'Prepared for weekly market pickup; limited shot batches move quickly.',
    shippingAvailability: 'Local pickup recommended; shipping eligibility is confirmed at checkout.',
    inventoryStatus: 'in_stock',
    featured: true,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/EJ3LK4ECIAME3LAUHBIBLZ2L.jpeg',
    seoTitle: 'Spicy Bloom Hibiscus Sea Moss Shot | Taste of Gratitude',
    seoDescription: 'Spicy Bloom is a hibiscus, citrus, cranberry, jalapeño, and sea moss shot for weekly Atlanta market pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=spicy-bloom',
    pairings: ['strawberry-bliss', 'golden-glow-gel'],
    tags: ['shot', 'spicy', 'hibiscus', 'citrus'],
  },
  {
    id: 'grateful-defense',
    slug: 'grateful-defense',
    name: 'Elderberry Ginger Shot',
    category: 'shots',
    weeklyStatus: 'active',
    price: 5,
    sizes: ['2oz shot'],
    ingredients: ['Elderberry', 'Cranberry', 'Apple', 'Ginger', 'Lemon', 'Echinacea', 'Sea Moss', 'Alkaline Water'],
    shortDescription: 'An elderberry, echinacea, ginger, lemon, cranberry, apple, and sea moss shot.',
    fullDescription: 'Elderberry Ginger Shot is a grab-and-go berry-forward shot: elderberry, cranberry, apple, ginger, lemon, echinacea, sea moss, and alkaline water in a concentrated 2oz bottle.',
    flavorNotes: 'Deep berry, tart cranberry, lemon brightness, and a ginger finish.',
    wellnessSupport: ['Berry-forward flavor', 'Tart cranberry', 'Ginger finish'],
    recommendedUse: 'Take chilled before errands, travel, market days, or whenever you want a quick elderberry-forward shot.',
    allergens: [],
    pickupAvailability: 'Prepared for weekly market pickup; limited shot batches move quickly.',
    shippingAvailability: 'Local pickup recommended; shipping eligibility is confirmed at checkout.',
    inventoryStatus: 'in_stock',
    featured: true,
    seasonal: false,
    image: 'https://127690646.cdn6.editmysite.com/uploads/1/2/7/6/127690646/7G2QSRNEWAACVG3DXL27W7KO.jpeg',
    seoTitle: 'Elderberry Ginger Sea Moss Shot | Taste of Gratitude',
    seoDescription: 'Elderberry Ginger Shot is an elderberry, cranberry, apple, ginger, lemon, echinacea, and sea moss shot for Atlanta pickup.',
    activeWeeklyMenu: true,
    soldOut: false,
    preorderOnly: true,
    marketPickupOnly: true,
    squareProductUrl: 'https://tasteofgratitude.shop/s/order?add=grateful-defense',
    pairings: ['elderberry-apple-gel', 'supplemint', 'black-minerals'],
    tags: ['shot', 'elderberry', 'ginger', 'berry'],
  },
  {
    id: 'boba-discontinued',
    slug: 'boba',
    name: 'Boba',
    category: 'inactive',
    weeklyStatus: 'inactive',
    price: 0,
    sizes: [],
    ingredients: [],
    shortDescription: 'Archived product history. Not part of the current Taste of Gratitude weekly menu.',
    fullDescription: 'Boba is intentionally archived so old catalog entries do not appear in the active weekly market menu.',
    flavorNotes: 'Archived.',
    wellnessSupport: [],
    recommendedUse: 'Not currently available.',
    allergens: [],
    pickupAvailability: 'Inactive.',
    shippingAvailability: 'Inactive.',
    inventoryStatus: 'inactive',
    featured: false,
    seasonal: false,
    image: FALLBACK_IMAGE,
    seoTitle: 'Archived Product | Taste of Gratitude',
    seoDescription: 'Archived Taste of Gratitude product.',
    activeWeeklyMenu: false,
    soldOut: true,
    preorderOnly: false,
    marketPickupOnly: false,
    tags: ['inactive', 'archived'],
  },
  {
    id: 'taro-discontinued',
    slug: 'taro',
    name: 'Taro',
    category: 'inactive',
    weeklyStatus: 'inactive',
    price: 0,
    sizes: [],
    ingredients: [],
    shortDescription: 'Archived product history. Not part of the current Taste of Gratitude weekly market menu.',
    fullDescription: 'Taro is intentionally archived so stale catalog entries do not drift into the active storefront.',
    flavorNotes: 'Archived.',
    wellnessSupport: [],
    recommendedUse: 'Not currently available.',
    allergens: [],
    pickupAvailability: 'Inactive.',
    shippingAvailability: 'Inactive.',
    inventoryStatus: 'inactive',
    featured: false,
    seasonal: false,
    image: FALLBACK_IMAGE,
    seoTitle: 'Archived Product | Taste of Gratitude',
    seoDescription: 'Archived Taste of Gratitude product.',
    activeWeeklyMenu: false,
    soldOut: true,
    preorderOnly: false,
    marketPickupOnly: false,
    tags: ['inactive', 'archived'],
  },
  {
    id: 'matcha-discontinued',
    slug: 'matcha',
    name: 'Matcha',
    category: 'inactive',
    weeklyStatus: 'inactive',
    price: 0,
    sizes: [],
    ingredients: [],
    shortDescription: 'Archived product history. Not part of the current Taste of Gratitude weekly market menu.',
    fullDescription: 'Matcha is intentionally archived so discontinued cafe-style products do not appear in the active market funnel.',
    flavorNotes: 'Archived.',
    wellnessSupport: [],
    recommendedUse: 'Not currently available.',
    allergens: [],
    pickupAvailability: 'Inactive.',
    shippingAvailability: 'Inactive.',
    inventoryStatus: 'inactive',
    featured: false,
    seasonal: false,
    image: FALLBACK_IMAGE,
    seoTitle: 'Archived Product | Taste of Gratitude',
    seoDescription: 'Archived Taste of Gratitude product.',
    activeWeeklyMenu: false,
    soldOut: true,
    preorderOnly: false,
    marketPickupOnly: false,
    tags: ['inactive', 'archived'],
  },
  archivedProduct('elderberry-moss', 'Elderberry Moss', 'Elderberry Moss is archived as legacy catalog history. Elderberry Apple Gel is the current active elderberry gel path.'),
  archivedProduct('pineapple-basil', 'Pineapple Basil', 'Pineapple Basil is archived as an older seasonal drink so it does not appear in the active weekly menu.'),
  archivedProduct('apple-cranberry', 'Apple Cranberry', 'Apple Cranberry is archived as an older seasonal drink so current refreshers stay accurate.'),
  archivedProduct('grateful-guardian', 'Grateful Guardian', 'Grateful Guardian is archived as legacy product history. Elderberry Ginger Shot is the current elderberry-forward shot in the weekly menu.'),
  archivedProduct('rejuvenate', 'Rejuvenate', 'Rejuvenate is archived as a discontinued catalog item and should not appear in the current weekly market menu.'),
  archivedProduct('berry-zinger', 'Berry Zinger', 'Berry Zinger is archived because the Square catalog entry lacks required storefront content (description, image, ingredients, benefits).'),
  archivedProduct('horchata', 'Horchata', 'Horchata is archived because the Square catalog entry lacks required storefront content (description, image, ingredients, benefits).'),
  archivedProduct('cream-topping', 'Cream Topping', 'Cream Topping is archived because it is an incomplete Square modifier/add-on item without required storefront content.'),
].map(product => approvedCuratedImage(product));

const CATEGORY_LABELS: Record<ProductCategory, string> = {
  lemonades: 'Lemonades & Drinks',
  refreshers: 'Refreshers',
  juices: 'Juices',
  gels: 'Sea Moss Gels',
  shots: 'Shots',
  bundles: 'Bundles',
  inactive: 'Archived',
};

const CATEGORY_ICONS: Record<ProductCategory, string> = {
  lemonades: '🍋',
  refreshers: '🍹',
  juices: '🥤',
  gels: '🌿',
  shots: '⚡',
  bundles: '🎁',
  inactive: '🗄️',
};

const TAXONOMY_CATEGORY_LABELS: Record<ProductCategory, string> = {
  lemonades: 'Lemonades & Juices',
  refreshers: 'Refreshers',
  juices: 'Juices',
  gels: 'Sea Moss Gels',
  shots: 'Shots',
  bundles: 'Bundles & Seasonal',
  inactive: 'Archived',
};

const FLAVOR_TO_PRODUCT_IDS: Record<string, string[]> = {
  'berry-forward': ['elderberry-apple-gel', 'strawberry-rose-ginger', 'grateful-defense'],
  'tropical': ['kissed-by-gods', 'electric-melon', 'peach-lemonade'],
  'green-fresh': ['grateful-greens-gel', 'supplemint', 'cucumber-mint-ginger'],
  'light-hydrating': ['calm-waters', 'cucumber-mint-ginger', 'peach-refresher'],
  'warm-spiced': ['spicy-bloom', 'healing-harmony-gel', 'kissed-by-gods'],
  'first-timer-variety': ['strawberry-bliss', 'calm-waters', 'grateful-greens-gel'],
};

export function normalizeProductKey(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .trim();
}

export function getAllProducts() {
  return PRODUCTS;
}

export function getActiveProducts() {
  return PRODUCTS.filter((product) => product.weeklyStatus !== 'inactive' &&
    !findUnapprovedCurrentMenuItem([product]));
}

export function getActiveWeeklyProducts({ includeSoldOut = true } = {}) {
  return PRODUCTS.filter((product) => {
    if (!product.activeWeeklyMenu || findUnapprovedCurrentMenuItem([product])) return false;
    if (!includeSoldOut && product.soldOut) return false;
    return product.weeklyStatus !== 'inactive';
  });
}

export function getFeaturedProducts() {
  return getActiveProducts().filter((product) => product.featured);
}

export function getBestSellerProducts() {
  const ids = ['kissed-by-gods', 'supplemint', 'strawberry-bliss', 'black-minerals'];
  return ids.map((id) => getProductBySlugOrId(id))
    .filter((product): product is MarketProduct => Boolean(product && !findUnapprovedCurrentMenuItem([product])));
}

export function getInactiveProducts() {
  return PRODUCTS.filter((product) => product.weeklyStatus === 'inactive');
}

export function getProductBySlugOrId(value: unknown) {
  const key = normalizeProductKey(value);
  if (!key) return null;
  return PRODUCTS.find((product) => normalizeProductKey(product.slug) === key || normalizeProductKey(product.id) === key) || null;
}

export const getProductBySlug = getProductBySlugOrId;

export function getProductByName(value: unknown) {
  const key = normalizeProductKey(value);
  if (!key) return null;
  return PRODUCTS.find((product) => normalizeProductKey(product.name) === key) || null;
}

export function getProductsByCategory(category: ProductCategory | string) {
  return getActiveProducts().filter((product) => product.category === category);
}

export function getInStockProducts() {
  return getActiveProducts().filter((product) => !product.soldOut && product.inventoryStatus !== 'sold_out');
}

export function getRecommendedProductsForFlavor(flavor: string) {
  const normalized = normalizeProductKey(flavor);
  const ids = FLAVOR_TO_PRODUCT_IDS[normalized] || FLAVOR_TO_PRODUCT_IDS['first-timer-variety'];
  return ids.map((id) => getProductBySlugOrId(id)).filter(Boolean) as MarketProduct[];
}

// Deprecated alias kept for compatibility during the flavor-direction migration.
export const getRecommendedProductsForGoal = getRecommendedProductsForFlavor;

export function getCategoryLabel(category: ProductCategory | string) {
  return CATEGORY_LABELS[category as ProductCategory] || String(category || 'Wellness');
}

export function getCategoryIcon(category: ProductCategory | string) {
  return CATEGORY_ICONS[category as ProductCategory] || '🌿';
}

export function getTaxonomyCategoryLabel(category: ProductCategory | string) {
  return TAXONOMY_CATEGORY_LABELS[category as ProductCategory] || getCategoryLabel(category);
}

export function isInactiveCatalogItem(product: { id?: unknown; slug?: unknown; name?: unknown }) {
  const keys = [product.id, product.slug, product.name].map(normalizeProductKey).filter(Boolean);
  if (keys.length === 0) return false;

  return getInactiveProducts().some((inactive) => {
    const inactiveKeys = [inactive.id, inactive.slug, inactive.name].map(normalizeProductKey);
    return keys.some((key) => inactiveKeys.some((inactiveKey) => key === inactiveKey || key.includes(inactiveKey)));
  });
}

function localVariationId(product: MarketProduct, index = 0) {
  return `tog-${index}-${normalizeProductKey(product.id).slice(0, 9)}`;
}

export function toStorefrontProduct(product: MarketProduct, index = 0) {
  const variationId = localVariationId(product, index);
  const categoryLabel = getCategoryLabel(product.category);
  const taxonomyCategoryLabel = getTaxonomyCategoryLabel(product.category);
  const categoryIcon = getCategoryIcon(product.category);
  // Curated marketing entries do not prove physical stock. A live, source-
  // verified inventory snapshot is the only authority for sellable quantity.
  const stock = product.soldOut ? 0 : null;

  return applyMerchantPrice({
    ...product,
    id: product.id,
    slug: product.slug,
    name: product.name,
    category: product.category,
    categoryLabel,
    displayCategory: categoryLabel,
    intelligentCategory: taxonomyCategoryLabel,
    description: product.shortDescription,
    shortDescription: product.shortDescription,
    fullDescription: product.fullDescription,
    productStory: product.fullDescription,
    flavorProfile: product.flavorNotes,
    flavorNotes: product.flavorNotes,
    intendedUse: product.wellnessSupport.join(', '),
    howToUse: product.recommendedUse,
    usageInstructions: product.recommendedUse,
    storageInstructions: product.category === 'gels'
      ? 'Keep refrigerated. Use a clean spoon and enjoy within the freshness window on the label.'
      : 'Keep refrigerated and drink chilled for best flavor.',
    price: product.price,
    priceCents: Math.round(product.price * 100),
    size: product.sizes[0] || 'Market item',
    image: product.image,
    images: [product.image].filter(Boolean),
    imageAlt: `${product.name} from Taste of Gratitude`,
    stock,
    inStock: false,
    inventoryVerified: false,
    isPreorder: product.preorderOnly || product.inventoryStatus === 'preorder',
    marketExclusive: product.marketPickupOnly,
    activeWeeklyMenu: product.activeWeeklyMenu,
    soldOut: product.soldOut,
    preorderOnly: product.preorderOnly,
    marketPickupOnly: product.marketPickupOnly,
    seasonal: product.seasonal,
    pickupAvailability: product.pickupAvailability,
    shippingAvailability: product.shippingAvailability,
    inventoryStatus: product.inventoryStatus,
    wellnessSupport: product.wellnessSupport,
    recommendedUse: product.recommendedUse,
    allergens: product.allergens,
    pairings: product.pairings || [],
    benefits: product.wellnessSupport,
    benefitStory: product.shortDescription,
    tags: product.tags || [],
    ingredients: product.ingredients.map((ingredient) => ({ name: ingredient })),
    categoryData: {
      name: taxonomyCategoryLabel,
      label: categoryLabel,
      icon: categoryIcon,
      description: `${categoryLabel} from the weekly Taste of Gratitude market menu`,
    },
    variations: product.sizes.length > 0
      ? product.sizes.map((size, sizeIndex) => ({
          id: localVariationId(product, sizeIndex),
          name: size,
          price: size.toLowerCase().includes('2oz') && product.category === 'gels' ? 11 : product.price,
          priceCents: Math.round((size.toLowerCase().includes('2oz') && product.category === 'gels' ? 11 : product.price) * 100),
        }))
      : [{ id: variationId, name: 'Market item', price: product.price, priceCents: Math.round(product.price * 100) }],
    variationId,
    catalogObjectId: undefined,
    checkoutReady: false,
    checkoutUnavailableReason: 'This weekly market item is not connected to Square checkout yet. Join the weekly menu email or ask at the market for current availability.',
    squareData: product.squareProductUrl ? { productUrl: product.squareProductUrl } : undefined,
    source: 'curated_weekly_market',
  });
}

export function mergeWithCuratedProduct<T extends Record<string, any>>(liveProduct: T, index = 0) {
  // Square's live "Blue Lotus" is the very same 16 oz sea moss gel as the
  // older curated "Blue Lotus Gel". Merge by merchant-approved alias to avoid
  // showing the obsolete 2 oz sample or a second uncheckoutable product.
  liveProduct = approvedLiveImage(liveProduct);
  const isBlueLotusSquareGel =
    normalizeProductKey(liveProduct.name) === 'blue-lotus' &&
    liveProduct.source === 'square_sync';
  const curated =
    getProductBySlugOrId(liveProduct.slug || liveProduct.id) ||
    getProductByName(liveProduct.name) ||
    (isBlueLotusSquareGel ? getProductBySlugOrId('blue-lotus-gel') : null);

  if (!curated) return applyMerchantPrice(liveProduct);

  const curatedProduct = toStorefrontProduct(curated, index);
  const fallback = approvedFallbackForProduct(liveProduct, curated);
  const safeImage = (image: any) => !fallback.allowed &&
    (typeof image === 'string' ? image : image?.url) === fallback.replacement ? undefined : image;
  const availableVariations = Array.isArray(liveProduct.variations) && liveProduct.variations.length > 0
    ? liveProduct.variations
    : curatedProduct.variations;
  const liveVariations = isBlueLotusSquareGel
    ? availableVariations.filter((variant: Record<string, any>) => /^16\s*oz(?:\b|$)/i.test(String(variant.name || '').trim()))
    : availableVariations;
  const sourceImages = Array.isArray(liveProduct.images)
    ? liveProduct.images.filter((image: any) => fallback.allowed ||
      (typeof image === 'string' ? image : image?.url) !== fallback.replacement)
    : [];
  const liveImages = sourceImages.length > 0
    ? sourceImages
    : fallback.allowed ? curatedProduct.images : [FALLBACK_IMAGE];
  const liveImage = safeImage(liveProduct.image) || safeImage(liveProduct.displayImage) ||
    (APPROVED_IMAGES.some(entry => entry.slug === curated.slug) && liveImages[0]) ||
    (fallback.allowed ? curatedProduct.image : FALLBACK_IMAGE);
  // Merchant-approved 16 oz Blue Lotus is $36. Never inherit the obsolete
  // Square 35-dollar default or surface a second sample variation.
  const livePrice = isBlueLotusSquareGel ? curatedProduct.price
    : typeof liveProduct.price === 'number' && liveProduct.price > 0
    ? liveProduct.price
    : curatedProduct.price;
  const firstLiveVariationId = liveVariations?.[0]?.id;
  const resolvedLiveVariationId = isBlueLotusSquareGel
    ? firstLiveVariationId || null
    : liveProduct.variationId ||
      liveProduct.catalogObjectId ||
      liveProduct.squareVariationId ||
      liveProduct.squareData?.variationId ||
      firstLiveVariationId ||
      null;
  const blueLotusNoStock = isBlueLotusSquareGel &&
    (Number(liveProduct.stock) <= 0 || liveProduct.inStock === false);
  const checkoutReady = isBlueLotusSquareGel
    ? !blueLotusNoStock && Boolean(firstLiveVariationId && !String(firstLiveVariationId).startsWith('tog-'))
    : liveProduct.checkoutReady === true || Boolean(
        resolvedLiveVariationId && !String(resolvedLiveVariationId).startsWith('tog-')
      );

  return applyMerchantPrice({
    ...liveProduct,
    curatedProductId: curated.id,
    slug: isBlueLotusSquareGel ? liveProduct.slug : curated.slug || liveProduct.slug,
    name: isBlueLotusSquareGel ? liveProduct.name : curated.name || liveProduct.name,
    category: curatedProduct.category,
    categoryLabel: curatedProduct.categoryLabel,
    displayCategory: curatedProduct.displayCategory,
    intelligentCategory: curatedProduct.intelligentCategory,
    categoryData: curatedProduct.categoryData,
    description: curated.shortDescription,
    shortDescription: curated.shortDescription,
    fullDescription: curated.fullDescription,
    productStory: curated.fullDescription,
    story: curated.fullDescription,
    flavorProfile: curated.flavorNotes,
    flavorNotes: curated.flavorNotes,
    intendedUse: curated.wellnessSupport.join(', '),
    howToUse: curated.recommendedUse,
    usageInstructions: curated.recommendedUse,
    pickupAvailability: curated.pickupAvailability,
    shippingAvailability: curated.shippingAvailability,
    inventoryStatus: curated.inventoryStatus,
    weeklyStatus: curated.weeklyStatus,
    wellnessSupport: curated.wellnessSupport,
    recommendedUse: curated.recommendedUse,
    allergens: curated.allergens,
    pairings: curated.pairings || [],
    benefits: curated.wellnessSupport,
    benefitStory: curated.shortDescription,
    tags: Array.from(new Set([...(liveProduct.tags || []), ...(curated.tags || [])])),
    ingredients: curatedProduct.ingredients,
    ...(!fallback.allowed && liveProduct.displayImage && !safeImage(liveProduct.displayImage)
      ? { displayImage: FALLBACK_IMAGE } : {}),
    image: liveImage,
    images: liveImages,
    imageAlt: `${curated.name} from Taste of Gratitude`,
    price: livePrice,
    priceCents: isBlueLotusSquareGel ? Math.round(livePrice * 100) : liveProduct.priceCents || Math.round(livePrice * 100),
    variations: liveVariations,
    variationId: resolvedLiveVariationId || curatedProduct.variationId,
    catalogObjectId: isBlueLotusSquareGel ? resolvedLiveVariationId : liveProduct.catalogObjectId || resolvedLiveVariationId || curatedProduct.catalogObjectId,
    checkoutReady,
    checkoutUnavailableReason: checkoutReady ? undefined : blueLotusNoStock
      ? 'Blue Lotus 16 oz is awaiting its next confirmed batch. Request availability—no charge until the batch and pickup or Georgia delivery eligibility are confirmed.'
      : curatedProduct.checkoutUnavailableReason,
    activeWeeklyMenu: curated.activeWeeklyMenu,
    soldOut: curated.soldOut,
    preorderOnly: curated.preorderOnly,
    marketPickupOnly: curated.marketPickupOnly,
    seasonal: curated.seasonal,
    stock: curated.soldOut ? 0 : liveProduct.stock ?? curatedProduct.stock,
    inStock: curated.soldOut ? false : liveProduct.inStock ?? curatedProduct.inStock,
    isPreorder: blueLotusNoStock ? false : (liveProduct.isPreorder ?? curatedProduct.isPreorder),
    marketExclusive: liveProduct.marketExclusive ?? curated.marketPickupOnly,
    seoTitle: curated.seoTitle,
    seoDescription: curated.seoDescription,
  });
}

export function getCuratedStorefrontProducts() {
  return getActiveProducts().map((product, index) => toStorefrontProduct(product, index));
}

export function getActiveWeeklyStorefrontProducts() {
  return getActiveWeeklyProducts().map((product, index) => toStorefrontProduct(product, index));
}

export default PRODUCTS;
